import {
  buildUnopenablePageUrl,
  getUnopenableReason,
  UNOPENABLE_PAGE_PATH,
} from "../shared/unopenable-page";

// Opening a tab for a page without loading it any more than needed, e.g.
// when importing a tree from a file: there’s no way to open a tab without
// the browser loading its page, so the tab is suspended as soon as its URL
// is known instead. Suspending it any earlier leaves it on `about:blank`,
// losing its URL. Waiting for just that keeps it down to a single request
// for the page itself, before any of its scripts, images or favicon.

// How long to wait for a tab’s URL to be known before giving up on
// suspending it: for a web page, whose server may just be slow to respond,
// and for any other URL, which the browser handles itself and so knows
// right away (within a few milliseconds, as observed). The latter running
// out means the browser couldn’t handle the URL at all, as with Chrome for
// another browser’s own scheme (e.g. `vivaldi://`): no event comes, and the
// tab is left with the URL pending forever, until activating it asks
// whether to open it in another app.
const WEB_URL_TIMEOUT_MS = 10_000;
const OTHER_URL_TIMEOUT_MS = 2000;

function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

/**
 * Tells when a tab’s URL becomes known, i.e. the first `onUpdated` event
 * reporting one. Listens from its creation on, so that an event arriving
 * before the caller gets the tab’s ID from `chrome.tabs.create()` isn’t
 * missed.
 */
export interface TabUrlWatcher {
  // The URL tab `tabId` turned out to have, or `undefined` if none was
  // reported within `timeoutMs`.
  waitForUrl: (tabId: number, timeoutMs: number) => Promise<string | undefined>;
  // Forget the URL already reported for tab `tabId`, before navigating it
  // somewhere else.
  forget: (tabId: number) => void;
  dispose: () => void;
}

/**
 * Start watching for tabs’ URLs—see `TabUrlWatcher`. Call `dispose` once
 * done.
 */
export function createTabUrlWatcher(): TabUrlWatcher {
  const reportedUrls = new Map<number, string>();
  const waiters = new Map<number, (url: string | undefined) => void>();

  const listener = (
    tabId: number,
    changeInfo: chrome.tabs.OnUpdatedInfo,
  ): void => {
    if (changeInfo.url === undefined) {
      return;
    }

    const resolve = waiters.get(tabId);
    if (resolve === undefined) {
      if (!reportedUrls.has(tabId)) {
        reportedUrls.set(tabId, changeInfo.url);
      }
      return;
    }
    waiters.delete(tabId);
    resolve(changeInfo.url);
  };
  chrome.tabs.onUpdated.addListener(listener);

  return {
    waitForUrl: (tabId, timeoutMs) => {
      const reportedUrl = reportedUrls.get(tabId);
      if (reportedUrl !== undefined) {
        reportedUrls.delete(tabId);
        return Promise.resolve(reportedUrl);
      }

      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiters.delete(tabId);
          resolve(undefined);
        }, timeoutMs);
        waiters.set(tabId, (url) => {
          clearTimeout(timer);
          resolve(url);
        });
      });
    },
    forget: (tabId) => {
      reportedUrls.delete(tabId);
    },
    dispose: () => {
      chrome.tabs.onUpdated.removeListener(listener);
      for (const resolve of waiters.values()) {
        resolve(undefined);
      }
      waiters.clear();
      reportedUrls.clear();
    },
  };
}

/**
 * How opening a tab turned out:
 * - `opened`: a tab was opened, on its own URL or, if Tabor can’t open
 *   that, on the unopenable page (see `unopenable-page.ts`)
 * - `failed`: no tab could be opened, even on the unopenable page, though
 *   the window is still there
 * - `windowGone`: the window to open it in is gone, so no other tab can be
 *   opened there either
 */
export type OpenTabResult =
  | {
      status: "opened";
      tabId: number;
      // Where the tab actually is, e.g. a login page it got redirected to.
      url: string;
      isSuspended: boolean;
      isUnopenablePage: boolean;
    }
  | { status: "failed" }
  | { status: "windowGone" };

async function tryCreateTab(
  windowId: number,
  url: string,
  isPinned: boolean,
): Promise<number | undefined> {
  try {
    const tab = await chrome.tabs.create({
      windowId,
      url,
      active: false,
      pinned: isPinned,
    });
    return tab.id;
  } catch (error) {
    console.error("Tabor: failed to open a tab", { windowId, url, error });
    return undefined;
  }
}

async function hasWindow(windowId: number): Promise<boolean> {
  try {
    await chrome.windows.get(windowId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Open a tab for `url` (titled `title`) at the end of window `windowId`, or
 * at the end of its pinned tabs if `pinned`, not active, and suspend it as
 * soon as its URL is known—see the top of this file. `watcher` must already
 * be watching (see `createTabUrlWatcher`).
 *
 * A URL Tabor can’t open is opened on the unopenable page instead: one
 * known upfront (see `getUnopenableReason`), one `chrome.tabs.create()`
 * fails to open, or one other than a web page’s that the browser doesn’t
 * handle (see `OTHER_URL_TIMEOUT_MS`). A web page whose URL takes too long
 * to be known is left loading rather than suspended.
 */
export async function openTabUnloaded(
  watcher: TabUrlWatcher,
  windowId: number,
  url: string,
  title: string,
  { pinned = false }: { pinned?: boolean } = {},
): Promise<OpenTabResult> {
  const unopenablePageUrl = buildUnopenablePageUrl(
    chrome.runtime.getURL(UNOPENABLE_PAGE_PATH),
    url,
    title,
  );

  let isUnopenablePage = getUnopenableReason(url) !== undefined;
  let tabId = await tryCreateTab(
    windowId,
    isUnopenablePage ? unopenablePageUrl : url,
    pinned,
  );
  if (tabId === undefined && !isUnopenablePage) {
    isUnopenablePage = true;
    tabId = await tryCreateTab(windowId, unopenablePageUrl, pinned);
  }
  if (tabId === undefined) {
    return (await hasWindow(windowId))
      ? { status: "failed" }
      : { status: "windowGone" };
  }

  const isWeb = !isUnopenablePage && isWebUrl(url);
  let knownUrl = await watcher.waitForUrl(
    tabId,
    isWeb ? WEB_URL_TIMEOUT_MS : OTHER_URL_TIMEOUT_MS,
  );
  if (knownUrl === undefined && !isUnopenablePage && !isWeb) {
    try {
      watcher.forget(tabId);
      await chrome.tabs.update(tabId, { url: unopenablePageUrl });
      isUnopenablePage = true;
      knownUrl = await watcher.waitForUrl(tabId, OTHER_URL_TIMEOUT_MS);
    } catch (error) {
      // E.g. the tab got closed in the meantime.
      console.error("Tabor: failed to show a tab as unopenable", {
        tabId,
        url,
        error,
      });
    }
  }

  const fallbackUrl = isUnopenablePage ? unopenablePageUrl : url;
  if (knownUrl === undefined) {
    return {
      status: "opened",
      tabId,
      url: fallbackUrl,
      isSuspended: false,
      isUnopenablePage,
    };
  }

  try {
    const discarded = await chrome.tabs.discard(tabId);
    if (discarded?.id !== undefined) {
      return {
        status: "opened",
        tabId: discarded.id,
        url: discarded.url || knownUrl,
        isSuspended: true,
        isUnopenablePage,
      };
    }
  } catch (error) {
    // E.g. a page the browser doesn’t let be suspended; it’s left loading.
    console.error("Tabor: failed to suspend an opened tab", {
      tabId,
      url,
      error,
    });
  }
  return {
    status: "opened",
    tabId,
    url: knownUrl,
    isSuspended: false,
    isUnopenablePage,
  };
}

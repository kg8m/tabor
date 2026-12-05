// The page Tabor opens in place of a tab it can’t open itself, e.g. one with
// a `javascript:` URL when importing a tree from a file: it shows the tab’s
// title and URL, so that the tab keeps its place in the tree and the user
// can open the page by hand.
//
// Only URLs known upfront not to be openable are told apart here. Others are
// found out by opening them: `chrome.tabs.create()` failing, or the tab
// ending up with no URL at all, as Chrome does for another browser’s own
// scheme, e.g. `vivaldi://`.

/**
 * The path of the page within the extension, for `chrome.runtime.getURL()`.
 */
export const UNOPENABLE_PAGE_PATH = "src/unopenable/index.html";

/**
 * Why Tabor doesn’t open a URL itself:
 * - `invalidUrl`: not an absolute URL, which `chrome.tabs.create()` would
 *   resolve against the extension’s own pages instead
 * - `javascriptUrl`: extensions aren’t allowed to open one
 * - `debugUrl`: one of the browser’s debug URLs, which crash, hang or quit
 *   the browser (or part of it)
 */
export type UnopenableReason = "invalidUrl" | "javascriptUrl" | "debugUrl";

// The hosts of Chromium’s debug URLs (e.g. `chrome://crash`), which act on
// the browser rather than show a page: those listed by `ChromeDebugURLs()`
// in Chromium’s `chrome/common/webui_url_constants.cc` (what
// `chrome://chrome-urls` shows under “For Debug”), including ones only on
// some platforms, plus the debug URLs defined in
// `third_party/blink/public/common/chrome_debug_urls.h` but missing from
// that list. Only some of them are refused by `chrome.tabs.create()`
// itself, and they aren’t tried out one by one, so as not to crash or quit
// the browser while at it: listing a harmless one only means showing it on
// the unopenable page rather than opening it.
const DEBUG_URL_HOSTS = new Set([
  "badcastcrash",
  "blink-oom",
  "checkcrash",
  "crash",
  "crashdump",
  "delayeduithreadhang",
  "gpu-java-crash",
  "gpuclean",
  "gpucrash",
  "gpuhang",
  "hang",
  "heapcorruptioncrash",
  "inducebrowsercrashforrealz",
  "inducebrowserdcheckforrealz",
  "inducebrowserheapcorruption",
  "java-crash",
  "kill",
  "memory-exhaust",
  "memory-pressure-critical",
  "memory-pressure-moderate",
  "quit",
  "restart",
  "shorthang",
  "uithreadhang",
  "v8-oom",
  "webuijserror",
]);

// Schemes whose URLs never point to the browser’s own pages, so never to
// one of its debug URLs either.
const WEB_PROTOCOLS = new Set(["http:", "https:", "file:", "data:", "blob:"]);

/**
 * Why Tabor doesn’t open `url` itself, or `undefined` if it does—as far as
 * can be told before opening it.
 *
 * A debug URL is recognized under any scheme for the browser’s own pages
 * (e.g. `chrome://quit`, `vivaldi://quit`) and as an `about:` URL (e.g.
 * `about:crash`), as browsers alias those to one another.
 */
export function getUnopenableReason(url: string): UnopenableReason | undefined {
  const parsed = URL.parse(url);
  if (parsed === null) {
    return "invalidUrl";
  }
  if (parsed.protocol === "javascript:") {
    return "javascriptUrl";
  }
  if (WEB_PROTOCOLS.has(parsed.protocol)) {
    return undefined;
  }

  // `about:` URLs have no host, only a path (e.g. `about:crash`).
  const [name = ""] = (parsed.hostname || parsed.pathname)
    .toLowerCase()
    .split("/", 1);
  return DEBUG_URL_HOSTS.has(name) ? "debugUrl" : undefined;
}

// Upper limits on the percent-encoded URL and title in the page’s query,
// keeping the page’s own URL well within Chrome’s 2 MiB limit: a URL or
// title that was fine as it was can still grow up to 9 times as long once
// encoded (e.g. Japanese text).
const MAX_ENCODED_URL_LENGTH = 1_000_000;
const MAX_ENCODED_TITLE_LENGTH = 10_000;

/**
 * `value` cut short so that it’s at most `maxLength` long once encoded with
 * `encodeURIComponent`, without splitting a character in two.
 */
function truncateEncoded(
  value: string,
  maxLength: number,
): { encoded: string; isTruncated: boolean } {
  const encoded = encodeURIComponent(value);
  if (encoded.length <= maxLength) {
    return { encoded, isTruncated: false };
  }

  let truncated = "";
  for (const character of value) {
    const next = truncated + encodeURIComponent(character);
    if (next.length > maxLength) {
      break;
    }
    truncated = next;
  }
  return { encoded: truncated, isTruncated: true };
}

/**
 * What the page shows: the tab’s original URL and title, and whether the URL
 * had to be cut short to fit in the page’s own URL—in which case it can’t be
 * opened from there.
 */
export interface UnopenablePageQuery {
  url: string;
  title: string;
  isUrlTruncated: boolean;
}

/**
 * The URL of the page (at `pageUrl`, i.e. `UNOPENABLE_PAGE_PATH` resolved by
 * `chrome.runtime.getURL()`) showing a tab with `url` and `title`. A title
 * too long to fit is cut short with an ellipsis; a URL too long to fit is
 * cut short and marked as such (see `UnopenablePageQuery`).
 */
export function buildUnopenablePageUrl(
  pageUrl: string,
  url: string,
  title: string,
): string {
  const encodedUrl = truncateEncoded(url, MAX_ENCODED_URL_LENGTH);
  const encodedTitle = truncateEncoded(title, MAX_ENCODED_TITLE_LENGTH);
  const parameters = [
    `url=${encodedUrl.encoded}`,
    `title=${encodedTitle.encoded}${encodedTitle.isTruncated ? encodeURIComponent("…") : ""}`,
  ];
  if (encodedUrl.isTruncated) {
    parameters.push("urlTruncated=1");
  }
  return `${pageUrl}?${parameters.join("&")}`;
}

/**
 * What the page is to show, read from its own URL’s query (`search`).
 */
export function parseUnopenablePageQuery(search: string): UnopenablePageQuery {
  const parameters = new URLSearchParams(search);
  return {
    url: parameters.get("url") ?? "",
    title: parameters.get("title") ?? "",
    isUrlTruncated: parameters.get("urlTruncated") === "1",
  };
}

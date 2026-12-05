import { describe, expect, it } from "vitest";
import {
  toOriginalPageTabChange,
  toSelfHealingUpdate,
  toTabUpdate,
} from "./tab-update";

function tab(overrides: Partial<chrome.tabs.Tab> = {}): chrome.tabs.Tab {
  return {
    status: "complete",
    discarded: false,
    ...overrides,
  } as chrome.tabs.Tab;
}

describe("toTabUpdate", () => {
  it("sets loading from changeInfo.status when this event reports one", () => {
    const update = toTabUpdate(
      { status: "loading" },
      tab({ status: "loading" }),
    );

    expect(update.loading).toBe(true);
  });

  it("clears loading from changeInfo.status when this event reports completion", () => {
    const update = toTabUpdate(
      { status: "complete" },
      tab({ status: "complete" }),
    );

    expect(update.loading).toBe(false);
  });

  it("clears a stuck loading from the live tab.status when this event has no status of its own", () => {
    const update = toTabUpdate(
      { title: "New title" },
      tab({ status: "complete" }),
    );

    expect(update.loading).toBe(false);
  });

  it("does not set loading from a stale tab.status when this event has no status of its own", () => {
    // Some pages (observed on Google Drive) can leave `tab.status` reading
    // “loading” indefinitely; an unrelated event (e.g. a title change)
    // shouldn’t latch onto that and force the spinner back on.
    const update = toTabUpdate(
      { title: "New title" },
      tab({ status: "loading" }),
    );

    expect(update.loading).toBeUndefined();
  });

  it("always reflects the live tab.discarded for suspended", () => {
    const update = toTabUpdate(
      { title: "New title" },
      tab({ discarded: true }),
    );

    expect(update.suspended).toBe(true);
  });

  it("only includes url/title/favIconUrl/pinned when changeInfo reports them", () => {
    const update = toTabUpdate({}, tab());

    expect(update).not.toHaveProperty("url");
    expect(update).not.toHaveProperty("title");
    expect(update).not.toHaveProperty("favIconUrl");
    expect(update).not.toHaveProperty("pinned");
  });

  it("includes url/title/favIconUrl/pinned when changeInfo reports them", () => {
    const update = toTabUpdate(
      {
        url: "https://example.com",
        title: "Example",
        favIconUrl: "https://example.com/favicon.ico",
        pinned: true,
      },
      tab(),
    );

    expect(update.url).toBe("https://example.com");
    expect(update.title).toBe("Example");
    expect(update.favIconUrl).toBe("https://example.com/favicon.ico");
    expect(update.pinned).toBe(true);
  });

  it("treats a file:// favIconUrl as no favicon", () => {
    // The side panel is an extension page and isn’t allowed to load
    // `file://` resources, so keeping one would just log a console error.
    const update = toTabUpdate(
      { favIconUrl: "file:///Users/example/project/favicon.ico" },
      tab(),
    );

    expect(update.favIconUrl).toBeUndefined();
  });

  it("keeps an empty favIconUrl update from clearing an existing favicon when there’s no accompanying navigation", () => {
    // Suspending a tab (chrome.tabs.discard) can fire onUpdated with an empty
    // favIconUrl mid-discard, with no url change—that’s not a real favicon
    // loss and shouldn’t wipe out the tree’s existing value.
    const update = toTabUpdate({ favIconUrl: "" }, tab({ discarded: true }));

    expect(update).not.toHaveProperty("favIconUrl");
  });

  it("clears favIconUrl when an empty value arrives alongside a navigation", () => {
    // A real navigation invalidates the previous page’s favicon, so clearing
    // it here (until the new one loads) is correct.
    const update = toTabUpdate(
      { url: "https://example.com/next", favIconUrl: "" },
      tab(),
    );

    expect(update.favIconUrl).toBeUndefined();
    expect(update).toHaveProperty("favIconUrl");
  });
});

describe("toSelfHealingUpdate", () => {
  it("clears loading when the tab is complete", () => {
    const update = toSelfHealingUpdate(tab({ status: "complete" }));

    expect(update.loading).toBe(false);
  });

  it("does not set loading when the tab reads as still loading", () => {
    // A tab reactivated right after closing one opened from it (or certain
    // pages like Google Drive) can have `tab.status` read “loading” long
    // past when it’s actually done, with nothing further ever correcting
    // it—so this must never turn the spinner on, only ever off.
    const update = toSelfHealingUpdate(tab({ status: "loading" }));

    expect(update.loading).toBeUndefined();
  });

  it("always reflects the live tab.discarded for suspended", () => {
    const update = toSelfHealingUpdate(tab({ discarded: true }));

    expect(update.suspended).toBe(true);
  });

  it("always reflects the live tab.audible", () => {
    const update = toSelfHealingUpdate(tab({ audible: true }));

    expect(update.audible).toBe(true);
  });

  it("treats a missing tab.audible as false", () => {
    const update = toSelfHealingUpdate(tab());

    expect(update.audible).toBe(false);
  });
});

describe("toOriginalPageTabChange", () => {
  it("reports the URL a tab finished loading", () => {
    const change = toOriginalPageTabChange(
      false,
      { status: "complete" },
      tab({ url: "https://example.com/login" }),
    );

    expect(change.loadedUrl).toBe("https://example.com/login");
  });

  it("reports the URL a tab already done loading navigated to", () => {
    const change = toOriginalPageTabChange(
      false,
      { url: "https://example.com/next" },
      tab({ url: "https://example.com/next" }),
    );

    expect(change.loadedUrl).toBe("https://example.com/next");
  });

  it("doesn’t report a URL while the tab is still loading", () => {
    // The tab may still be redirected somewhere else, e.g. a login page.
    const change = toOriginalPageTabChange(
      false,
      { url: "https://example.com/page" },
      tab({ status: "loading", url: "https://example.com/page" }),
    );

    expect(change.loadedUrl).toBeUndefined();
  });

  it("doesn’t report a URL for a suspended tab", () => {
    const change = toOriginalPageTabChange(
      false,
      { status: "complete" },
      tab({ discarded: true, url: "https://example.com/page" }),
    );

    expect(change.loadedUrl).toBeUndefined();
  });

  it("reports a tab starting to load while not active", () => {
    const change = toOriginalPageTabChange(
      true,
      { status: "loading" },
      tab({ status: "loading", active: false }),
    );

    expect(change).toEqual({
      wasSuspended: true,
      isActive: false,
      hasStartedLoadingInBackground: true,
      loadedUrl: undefined,
    });
  });

  it("doesn’t report the active tab starting to load as loading in the background", () => {
    const change = toOriginalPageTabChange(
      true,
      { status: "loading" },
      tab({ status: "loading", active: true }),
    );

    expect(change.hasStartedLoadingInBackground).toBe(false);
  });
});

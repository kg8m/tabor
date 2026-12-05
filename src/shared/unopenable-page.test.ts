import { describe, expect, it } from "vitest";
import {
  buildUnopenablePageUrl,
  getUnopenableReason,
  parseUnopenablePageQuery,
} from "./unopenable-page";

describe("getUnopenableReason", () => {
  it.each([
    "https://example.com/",
    // eslint-disable-next-line unicorn/prefer-https -- An http URL is what’s tested here.
    "http://example.com/",
    "file:///Users/me/index.html",
    "data:text/html,<title>Data</title>hello",
    "view-source:https://example.com/",
    "about:blank",
    "chrome://settings/",
    "chrome://extensions/?id=abc",
    "chrome-extension://abc/options.html",
    "vivaldi://settings/",
    // A debug URL’s host only matters for the browser’s own pages.
    "https://crash/",
    "https://example.com/quit",
  ])("opens %s", (url) => {
    expect(getUnopenableReason(url)).toBeUndefined();
  });

  it.each(["", "index.html", "/path", "example.com"])(
    "doesn’t open %j, which isn’t an absolute URL",
    (url) => {
      expect(getUnopenableReason(url)).toBe("invalidUrl");
    },
  );

  it.each(["javascript:void(0)", "JavaScript:alert(1)"])(
    "doesn’t open %s, a JavaScript URL",
    (url) => {
      expect(getUnopenableReason(url)).toBe("javascriptUrl");
    },
  );

  it.each([
    "chrome://crash",
    "chrome://crash/",
    "chrome://crash/rust",
    "chrome://quit/",
    "chrome://restart",
    "chrome://inducebrowsercrashforrealz",
    "chrome://crash/browser/use-after-free",
    "chrome://blink-oom/worker/",
    "chrome://v8-oom/",
    "CHROME://KILL",
    "vivaldi://quit",
    "edge://hang",
    "about:crash",
  ])("doesn’t open %s, a debug URL", (url) => {
    expect(getUnopenableReason(url)).toBe("debugUrl");
  });
});

describe("buildUnopenablePageUrl and parseUnopenablePageQuery", () => {
  const pageUrl = "chrome-extension://abc/src/unopenable/index.html";

  const roundTrip = (url: string, title: string) => {
    const built = buildUnopenablePageUrl(pageUrl, url, title);
    return { built, query: parseUnopenablePageQuery(new URL(built).search) };
  };

  it("passes the URL and title through the page’s query", () => {
    const url = "javascript:alert('a & b + c = 100%')";
    const title = "日本語 #1 ?x=y";

    const { built, query } = roundTrip(url, title);

    expect(built.startsWith(`${pageUrl}?`)).toBe(true);
    expect(query).toEqual({ url, title, isUrlTruncated: false });
  });

  it("cuts a title too long to fit short, with an ellipsis", () => {
    // 9 characters each once encoded
    const title = "あ".repeat(2000);

    const { query } = roundTrip("javascript:void(0)", title);

    expect(query.title).toBe(`${"あ".repeat(1111)}…`);
    expect(query.isUrlTruncated).toBe(false);
  });

  it("cuts a URL too long to fit short, marking it as such", () => {
    const url = `javascript:${"%".repeat(400_000)}`;

    const { built, query } = roundTrip(url, "Title");

    expect(query.isUrlTruncated).toBe(true);
    expect(url.startsWith(query.url)).toBe(true);
    // `javascript:` takes 13 characters once encoded, and each `%` 3.
    expect(query.url.length).toBe(11 + Math.floor((1_000_000 - 13) / 3));
    expect(built.length).toBeLessThan(2 * 1024 * 1024);
  });

  it("doesn’t split a character in two when cutting short", () => {
    // 12 characters each once encoded, as a surrogate pair
    const title = "😀".repeat(1000);

    const { query } = roundTrip("javascript:void(0)", title);

    expect(query.title).toBe(`${"😀".repeat(833)}…`);
  });

  it("reads a missing parameter as empty", () => {
    expect(parseUnopenablePageQuery("")).toEqual({
      url: "",
      title: "",
      isUrlTruncated: false,
    });
  });
});

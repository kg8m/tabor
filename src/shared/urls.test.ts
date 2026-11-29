import { describe, expect, it } from "vitest";
import { isEquivalentUrl } from "./urls";

describe("isEquivalentUrl", () => {
  it("treats identical URLs as equivalent", () => {
    expect(
      isEquivalentUrl("https://example.com/a?b=1", "https://example.com/a?b=1"),
    ).toBe(true);
  });

  describe("for http(s) URLs", () => {
    it("ignores http vs. https", () => {
      expect(
        // eslint-disable-next-line unicorn/prefer-https -- the http URL is the point of this test
        isEquivalentUrl("http://example.com/a", "https://example.com/a"),
      ).toBe(true);
    });

    it("ignores a leading www. on the host", () => {
      expect(
        isEquivalentUrl("https://www.example.com/a", "https://example.com/a"),
      ).toBe(true);
    });

    it("ignores a trailing slash on the path", () => {
      expect(
        isEquivalentUrl("https://example.com/a/", "https://example.com/a"),
      ).toBe(true);
    });

    it("ignores all of those at once", () => {
      expect(
        isEquivalentUrl(
          // eslint-disable-next-line unicorn/prefer-https -- the http URL is the point of this test
          "http://www.example.com/a/b/",
          "https://example.com/a/b",
        ),
      ).toBe(true);
    });

    it("distinguishes a different fragment, which can select a different page in a hash-routed app", () => {
      expect(
        isEquivalentUrl(
          "https://app.example.com/#/inbox/123",
          "https://app.example.com/#/login",
        ),
      ).toBe(false);
      expect(
        isEquivalentUrl("https://example.com/a#top", "https://example.com/a"),
      ).toBe(false);
    });

    it("still ignores a trailing slash on the path when there’s a fragment", () => {
      expect(
        isEquivalentUrl(
          "https://example.com/a/#top",
          "https://example.com/a#top",
        ),
      ).toBe(true);
    });

    it("treats a root path with and without its slash as equivalent", () => {
      expect(
        isEquivalentUrl("https://example.com", "https://example.com/"),
      ).toBe(true);
    });

    it("ignores case in the scheme and host and a default port, as `URL` normalizes them", () => {
      expect(
        isEquivalentUrl("HTTPS://Example.COM:443/a", "https://example.com/a"),
      ).toBe(true);
    });

    it("distinguishes a different query", () => {
      expect(
        isEquivalentUrl("https://example.com/a?b=1", "https://example.com/a"),
      ).toBe(false);
      expect(
        isEquivalentUrl(
          "https://example.com/a?utm_source=x",
          "https://example.com/a",
        ),
      ).toBe(false);
    });

    it("distinguishes a different path", () => {
      expect(
        isEquivalentUrl("https://example.com/a", "https://example.com/b"),
      ).toBe(false);
      expect(
        isEquivalentUrl(
          "https://example.com/login?return=%2Fa",
          "https://example.com/a",
        ),
      ).toBe(false);
    });

    it("distinguishes a different host, including a subdomain other than www.", () => {
      expect(
        isEquivalentUrl("https://example.org/a", "https://example.com/a"),
      ).toBe(false);
      expect(
        isEquivalentUrl("https://app.example.com/a", "https://example.com/a"),
      ).toBe(false);
    });

    it("distinguishes a non-default port", () => {
      expect(
        isEquivalentUrl("https://example.com:8443/a", "https://example.com/a"),
      ).toBe(false);
    });

    it("only drops a single trailing slash, not an empty path segment before it", () => {
      expect(
        isEquivalentUrl("https://example.com/a//", "https://example.com/a"),
      ).toBe(false);
    });
  });

  describe("for other URLs", () => {
    it("distinguishes a trailing slash and fragment", () => {
      expect(isEquivalentUrl("chrome://settings/", "chrome://settings")).toBe(
        false,
      );
      expect(
        isEquivalentUrl("file:///tmp/a.html#top", "file:///tmp/a.html"),
      ).toBe(false);
    });

    it("treats identical URLs as equivalent", () => {
      expect(isEquivalentUrl("chrome://settings/", "chrome://settings/")).toBe(
        true,
      );
    });

    it("never treats one as equivalent to an http(s) URL", () => {
      expect(
        isEquivalentUrl("ftp://example.com/a", "https://example.com/a"),
      ).toBe(false);
    });
  });

  describe("for strings that don’t parse as URLs", () => {
    it("compares them as-is", () => {
      expect(isEquivalentUrl("not a url", "not a url")).toBe(true);
      expect(isEquivalentUrl("not a url", "not a url/")).toBe(false);
    });

    it("never treats one as equivalent to a parsable URL", () => {
      expect(isEquivalentUrl("", "https://example.com/")).toBe(false);
    });
  });
});

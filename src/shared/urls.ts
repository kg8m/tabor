const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * `url` reduced to what `isEquivalentUrl` compares: for an http(s) URL, its
 * host (with any port, but without a leading `www.`), path (without a
 * trailing slash, except for the root path itself), query, and
 * fragment—dropping the scheme altogether. Any other URL is compared as
 * `URL` serializes it, and one that doesn’t parse at all as-is.
 */
function toComparableUrl(url: string): string {
  const parsed = URL.parse(url);
  if (parsed === null) {
    return url;
  }
  if (!HTTP_PROTOCOLS.has(parsed.protocol)) {
    return parsed.href;
  }

  const host = parsed.host.replace(/^www\./, "");
  const path =
    parsed.pathname.length > 1 && parsed.pathname.endsWith("/")
      ? parsed.pathname.slice(0, -1)
      : parsed.pathname;
  return `${host}${path}${parsed.search}${parsed.hash}`;
}

/**
 * Whether `a` and `b` point to the same page, ignoring the differences a
 * harmless redirect commonly introduces: `http` vs. `https`, a leading
 * `www.` on the host, and a trailing slash on the path. Only applies to
 * http(s) URLs; any other pair (e.g. `chrome://` or `file://`) has to match
 * exactly.
 *
 * Deliberately narrower than a general-purpose URL normalizer:
 * - A query difference (even a tracking parameter like `utm_source`) still
 *   counts, since a query can just as well select a different page.
 * - So does a fragment difference, which selects a different page in a
 *   hash-routed app (e.g. `/#/inbox` vs. `/#/login`). Ignoring it buys
 *   little anyway: a redirect without a fragment of its own keeps the
 *   original one.
 *
 * `URL` itself already takes care of case in the scheme and host, a
 * default port, and `.`/`..` path segments. Percent-encoding differences
 * aren’t normalized, since both URLs compared here come from Chrome, which
 * canonicalizes a tab’s URL itself before reporting it.
 */
export function isEquivalentUrl(a: string, b: string): boolean {
  return toComparableUrl(a) === toComparableUrl(b);
}

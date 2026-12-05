import { isEquivalentUrl } from "../urls";
import type { OriginalPage, TabNode, TreeState } from "./types";

// Remembering a suspended tab’s page (`TabNode.originalPage`) and taking the
// tab back to it once it’s activated, for a suspended tab that gets reloaded
// somewhere else instead—typically a login page, when Chrome reloads a
// suspended tab on a page behind a login after a browser restart and its
// session has expired by then.
//
// The return trip only happens when the tab is activated, one tab at a
// time, so that a service keeping where to go back after logging in in its
// session (rather than in the login page’s URL) remembers that tab’s own
// page: reloading several suspended tabs at once would leave every one of
// them pointing to whichever was reloaded last. `shouldReturn` keeps that
// return trip from repeating needlessly, e.g. reloading a half-filled login
// form every time the tab is switched back to after looking up a 2FA code
// elsewhere. It’s set whenever something may have sent the tab, or the
// service’s idea of where to go back, somewhere else since the tab last
// requested its original page:
// - the tab gets suspended (`recordOriginalPage`)
// - the tab reloads while in the background (e.g. Chrome reloading it after
//   a browser restart)
// - another tab on the same origin requests its own original page
//   (`markOriginalPagesForReturn`)
// and cleared once the tab itself requests its original page, whether
// Tabor sends it back there or Chrome reloads it there on activation.

function updateOriginalPage(
  tree: TreeState,
  id: number,
  originalPage: OriginalPage | null,
): TreeState {
  const node = tree.nodes[id];
  if (node === undefined) {
    return tree;
  }

  return {
    ...tree,
    nodes: { ...tree.nodes, [id]: { ...node, originalPage } },
  };
}

/**
 * Remember the page tab `id` is on as its original page, for a tab that
 * just got suspended, and mark it to be taken back there once activated.
 *
 * A tab that already has an original page keeps it, only getting marked
 * again: it may have been suspended again on a login page before making it
 * back, and that login page mustn’t replace the page it’s trying to get
 * back to.
 */
export function recordOriginalPage(tree: TreeState, id: number): TreeState {
  const node = tree.nodes[id];
  if (node === undefined) {
    return tree;
  }

  if (node.originalPage !== null) {
    return setOriginalPageShouldReturn(tree, id, true);
  }

  return updateOriginalPage(tree, id, {
    url: node.url,
    title: node.title,
    favIconUrl: node.favIconUrl,
    shouldReturn: true,
  });
}

/**
 * Forget tab `id`’s original page once it has landed on `url` equivalent to
 * it (see `isEquivalentUrl`)—it made it back, so there’s nothing more to
 * keep.
 */
export function forgetOriginalPageIfReached(
  tree: TreeState,
  id: number,
  url: string,
): TreeState {
  const originalPage = tree.nodes[id]?.originalPage;
  const hasReached =
    originalPage != null && isEquivalentUrl(url, originalPage.url);
  return hasReached ? updateOriginalPage(tree, id, null) : tree;
}

/**
 * Set or clear whether tab `id` is to be taken back to its original page
 * once activated. Does nothing for a tab without an original page.
 */
export function setOriginalPageShouldReturn(
  tree: TreeState,
  id: number,
  shouldReturn: boolean,
): TreeState {
  const originalPage = tree.nodes[id]?.originalPage;
  return originalPage == null || originalPage.shouldReturn === shouldReturn
    ? tree
    : updateOriginalPage(tree, id, { ...originalPage, shouldReturn });
}

/**
 * What just happened to a tab, as far as its original page is concerned.
 */
export interface OriginalPageTabChange {
  // Whether the tab was suspended before this change. The tab’s state after
  // it is read from the tree.
  wasSuspended: boolean;
  // Whether the tab is the active one in its window.
  isActive: boolean;
  // Whether the tab started loading while not active, e.g. Chrome reloading
  // it after a browser restart.
  hasStartedLoadingInBackground: boolean;
  // The URL the tab has finished loading, if it just did.
  loadedUrl: string | undefined;
}

/**
 * Keep tab `id`’s original page up to date with `change`, for a tree that
 * already reflects the tab’s state after it:
 * - a suspended tab gets its page recorded once it becomes suspended, or
 *   whenever it’s found suspended without one, e.g. a tab restored without
 *   loading it at startup, which Tabor never saw before it got suspended.
 *   Not an active tab, though: an active tab can’t actually be suspended,
 *   and Chrome briefly reports a suspended tab being activated as unloaded
 *   once more while reloading it, after it already counted as requesting
 *   its original page (see `isReloadingOriginalPage`). Recording it there
 *   would mark it again, taking it back once more next time it’s activated
 * - a tab that finished loading its original page has it forgotten
 * - a tab that started loading in the background gets marked to be taken
 *   back, as it may have been sent somewhere else
 */
export function trackOriginalPage(
  tree: TreeState,
  id: number,
  change: OriginalPageTabChange,
): TreeState {
  const node = tree.nodes[id];
  if (node === undefined) {
    return tree;
  }

  if (node.suspended) {
    const shouldRecord =
      !change.isActive && (node.originalPage === null || !change.wasSuspended);
    return shouldRecord ? recordOriginalPage(tree, id) : tree;
  }

  if (change.loadedUrl !== undefined) {
    const forgotten = forgetOriginalPageIfReached(tree, id, change.loadedUrl);
    if (forgotten !== tree) {
      return forgotten;
    }
  }

  return change.hasStartedLoadingInBackground
    ? setOriginalPageShouldReturn(tree, id, true)
    : tree;
}

/**
 * Record the original page of every suspended tab without one, e.g. right
 * after restoring a tree at startup, when tabs restored without loading
 * them show up already suspended.
 */
export function recordOriginalPagesOfSuspendedTabs(tree: TreeState): TreeState {
  let updated = tree;
  for (const node of Object.values(tree.nodes)) {
    if (node.suspended && node.originalPage === null) {
      updated = recordOriginalPage(updated, node.id);
    }
  }
  return updated;
}

/**
 * The origin of `node`’s original page, or `undefined` if it has none—or
 * one without a meaningful origin (e.g. a `file://` page), which no other
 * page shares a session with.
 */
export function getOriginalPageOrigin(node: TabNode): string | undefined {
  if (node.originalPage === null) {
    return undefined;
  }

  const origin = URL.parse(node.originalPage.url)?.origin;
  return origin === undefined || origin === "null" ? undefined : origin;
}

/**
 * Mark every tab whose original page is on `origin` (except `exceptId`) to
 * be taken back there once activated—for when tab `exceptId` is about to
 * request its own original page on that origin, which may overwrite where
 * the service would send the others back to after logging in.
 */
export function markOriginalPagesForReturn(
  tree: TreeState,
  origin: string,
  exceptId: number,
): TreeState {
  let updated = tree;
  for (const node of Object.values(tree.nodes)) {
    if (node.id !== exceptId && getOriginalPageOrigin(node) === origin) {
      updated = setOriginalPageShouldReturn(updated, node.id, true);
    }
  }
  return updated;
}

/**
 * Where to take `node` once it’s activated: its original page, if it’s
 * marked to be taken back there and isn’t already on it—`undefined`
 * otherwise.
 */
export function resolveOriginalPageReturn(node: TabNode): string | undefined {
  const { originalPage } = node;
  if (
    originalPage === null ||
    !originalPage.shouldReturn ||
    isEquivalentUrl(node.url, originalPage.url)
  ) {
    return undefined;
  }

  return originalPage.url;
}

/**
 * Whether activating `node`, suspended before it was activated or not
 * (`wasSuspended`), has Chrome reload it on its original page by itself—a
 * request for that page as much as Tabor taking it back there is (see
 * `resolveOriginalPageReturn`).
 */
export function isReloadingOriginalPage(
  node: TabNode,
  wasSuspended: boolean,
): boolean {
  return (
    wasSuspended &&
    node.originalPage !== null &&
    isEquivalentUrl(node.url, node.originalPage.url)
  );
}

/**
 * The original page to show `node` as, in place of the page it’s on: its
 * original page, as long as it hasn’t made it back there—`undefined`
 * otherwise. Shown whether or not it’s marked to be taken back (see
 * `shouldReturn`), as the tab still has a page to get back to either way.
 */
export function getOriginalPageToShow(node: TabNode): OriginalPage | undefined {
  const { originalPage } = node;
  return originalPage === null || isEquivalentUrl(node.url, originalPage.url)
    ? undefined
    : originalPage;
}

/**
 * Forget the original pages of tabs `ids`, for when the user no longer
 * wants them taken back there (e.g. a page they’ve stopped logging in to).
 * Tabs without one are left alone.
 */
export function forgetOriginalPages(tree: TreeState, ids: number[]): TreeState {
  let updated = tree;
  for (const id of ids) {
    if (updated.nodes[id]?.originalPage != null) {
      updated = updateOriginalPage(updated, id, null);
    }
  }
  return updated;
}

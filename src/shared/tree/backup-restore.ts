import type { BackupWindow } from "./backup";
import type { ImportedTab } from "./import";
import { removeTab, replaceTabId } from "./mutations";
import {
  addUnmatchedAsRoots,
  applyMatches,
  createRestoreSession,
  matchActualTabs,
  type ActualTab,
} from "./restore";
import { flattenDepthFirst } from "./queries";
import type { TabNode, TreeState } from "./types";
import { matchWindows } from "./window-matching";

// Restoring a window’s tree to a backup snapshot on request (see
// `handleRestoreBackup`), as opposed to reconciling a saved tree at startup
// (see `restoreTree`). Unlike at startup, the window already has a tree of
// its own, which holds the parent/child relationships of tabs the backup
// doesn’t know, e.g. ones opened since it was taken. Restoring shouldn’t
// break those apart, as they have nothing to do with the backup. The
// backup’s tabs missing from the window are opened anew, in their places in
// the backup’s tree.
//
// The tree to end up with (the “target”) is built upfront, with each tab to
// open standing in as a node with a made-up, negative ID (a “placeholder”).
// Each placeholder then takes over its tab’s ID once the tab is open.
// Building the target as tabs open instead would mean moving a matched tab
// back under its parent once that parent opens, having had it promoted in
// the meantime. Placeholders never leave the target, which is kept in
// memory: what’s saved is the target without them (see
// `withoutPlaceholders`), so none can outlive the service worker.

/**
 * Which of a backup’s windows is the one that now holds the tree `treeId`
 * and has `actualTabs` open, by its key in `windows`, or `undefined` if none
 * seems to be.
 *
 * The same tree ID settles it, however little the tabs overlap: a backup is
 * needed the most after closing most of a window’s tabs by mistake, which is
 * just when their URLs no longer tell it’s the same window. Only without one
 * (e.g. the backup has no tree IDs, or the window was closed and its tabs
 * opened in a new one) are the windows matched by URL, as at startup (see
 * `matchWindows`). The window IDs the backup is keyed by can’t be relied on
 * for either, as they don’t survive a browser restart.
 */
export function findBackupWindowId(
  windows: Readonly<Record<number, BackupWindow>>,
  treeId: string | undefined,
  actualTabs: ActualTab[],
): number | undefined {
  const entries = Object.entries(windows);

  if (treeId !== undefined) {
    const sameTree = entries.find(([, window]) => window.treeId === treeId);
    if (sameTree !== undefined) {
      return Number(sameTree[0]);
    }
  }

  const [match] = matchWindows(
    // The whole backup was saved at once, so there’s no recency to tell its
    // windows apart by: any `savedAt` does, as long as they all share it.
    entries.map(([id, { tree }]) => ({ id, tree, savedAt: 0 })),
    // Only one window to match, so its ID makes no difference.
    [{ windowId: 0, tabs: actualTabs }],
  );
  return match?.savedId === undefined ? undefined : Number(match.savedId);
}

/**
 * The page to open a tab for `node` on, missing from the window when
 * restoring a backup: the node’s original page if it has one, as the node’s
 * own URL is then e.g. the login page it got redirected to, which would be
 * pointless to open.
 */
export function getBackupNodeOpenPage(
  node: TabNode,
): Pick<TabNode, "url" | "title" | "favIconUrl"> {
  const page = node.originalPage ?? node;
  return { url: page.url, title: page.title, favIconUrl: page.favIconUrl };
}

/**
 * `backupTree`’s nodes matched to `actualTabs` by URL the same way as at
 * startup (see `restoreTree`): the matched ones by their actual tab IDs,
 * the actual tabs left unmatched, and the nodes left unmatched—those whose
 * tabs restoring is to open—depth first.
 */
function matchBackup(
  backupTree: TreeState,
  actualTabs: readonly ActualTab[],
): {
  matchedIds: ReadonlyMap<number, number>;
  unmatchedActualTabs: ActualTab[];
  missingNodes: TabNode[];
} {
  const session = createRestoreSession(backupTree);
  const unmatchedActualTabs = matchActualTabs(session, actualTabs);
  const missingNodes = flattenDepthFirst(backupTree).filter(
    (node) => !session.matchedIds.has(node.id),
  );
  return { matchedIds: session.matchedIds, unmatchedActualTabs, missingNodes };
}

/**
 * `backupTree`’s nodes with no matching tab among `actualTabs`, depth
 * first: those whose tabs restoring it is to open, e.g. to point them out
 * before restoring.
 */
export function findMissingBackupNodes(
  backupTree: TreeState,
  actualTabs: readonly ActualTab[],
): TabNode[] {
  return matchBackup(backupTree, actualTabs).missingNodes;
}

/**
 * A tab to open when restoring a backup, standing in the target tree as
 * the node `placeholderId`.
 */
export interface BackupTabToOpen {
  placeholderId: number;
  url: string;
  title: string;
  favIconUrl: string | undefined;
  pinned: boolean;
}

/**
 * The tree to end up with when restoring `backupTree` to the window’s tabs
 * as they stand, along with the tabs to open for it, in the order to open
 * them in—see the top of this file.
 *
 * The backup’s nodes are matched to `actualTabs` by URL the same way as at
 * startup (see `restoreTree`), and laid out in its own tree. Each node with
 * no matching tab is kept in its place as a placeholder, numbered from -1
 * depth first, so that a parent always comes before its children. It
 * carries its page (see `getBackupNodeOpenPage`), its pinned state, note and
 * collapsed state, and stands for a suspended tab.
 *
 * A tab the backup doesn’t know keeps its parent in `currentTree`, the
 * window’s tree as it stands, whether or not its parent is in the backup:
 * it follows its parent wherever the backup puts it. Among its siblings, it
 * goes right after the nearest one before it in `currentTree` still under
 * the same parent, or first if there’s none. A tab not in `currentTree` at
 * all (e.g. one whose `onCreated` is still queued up) goes where it actually
 * sits in the tab strip, as a root, the same as at startup.
 */
export function buildBackupRestoreTarget(
  backupTree: TreeState,
  currentTree: TreeState,
  actualTabs: readonly ActualTab[],
): { tree: TreeState; tabsToOpen: BackupTabToOpen[] } {
  const { matchedIds, unmatchedActualTabs, missingNodes } = matchBackup(
    backupTree,
    actualTabs,
  );

  const tabsToOpen: BackupTabToOpen[] = [];
  const idsInTarget = new Map(matchedIds);
  for (const node of missingNodes) {
    const placeholderId = -(tabsToOpen.length + 1);
    idsInTarget.set(node.id, placeholderId);
    tabsToOpen.push({
      placeholderId,
      ...getBackupNodeOpenPage(node),
      pinned: node.pinned,
    });
  }

  // Each placeholder stands in for its tab as an actual tab would, so that
  // `applyMatches` lays it out along with the matched ones.
  const placeholderTabs: ActualTab[] = tabsToOpen.map((tab) => ({
    id: tab.placeholderId,
    url: tab.url,
    title: tab.title,
    favIconUrl: tab.favIconUrl,
    pinned: tab.pinned,
    loading: false,
    suspended: true,
    audible: false,
  }));
  let result = applyMatches(backupTree, idsInTarget, [
    ...actualTabs,
    ...placeholderTabs,
  ]);

  const unmatchedById = new Map(
    unmatchedActualTabs.map((tab) => [tab.id, tab]),
  );
  // Depth first, so that a tab’s parent and the siblings before it are
  // already placed by the time it’s placed itself.
  for (const currentNode of flattenDepthFirst(currentTree)) {
    const actualTab = unmatchedById.get(currentNode.id);
    if (actualTab === undefined) {
      continue;
    }
    result = insertKeepingCurrentPlace(
      result,
      currentTree,
      currentNode,
      actualTab,
    );
    unmatchedById.delete(currentNode.id);
  }

  result = addUnmatchedAsRoots(
    result,
    unmatchedActualTabs.filter((tab) => unmatchedById.has(tab.id)),
    actualTabs,
  );
  return { tree: result, tabsToOpen };
}

function isPlaceholderId(id: number): boolean {
  return id < 0;
}

/**
 * `tree` without its placeholders (see the top of this file), each of their
 * children promoted in their place the same way as by `removeTab`. This is
 * the tree to save while some tabs are still to open, and once done, without
 * those that couldn’t be opened.
 */
export function withoutPlaceholders(tree: TreeState): TreeState {
  let result = tree;
  for (const node of Object.values(tree.nodes)) {
    if (isPlaceholderId(node.id)) {
      result = removeTab(result, node.id);
    }
  }
  return result;
}

/**
 * `tree` with `opened`, the tab just opened for `tab`, in the place of its
 * placeholder, keeping its children and its note, collapsed and pinned
 * state. Like an imported tab (see `addImportedTab`), it gets `tab`’s page
 * as its original page, to be taken back there once activated in case it
 * got redirected—unless it was opened on the unopenable page instead.
 */
export function fillPlaceholder(
  tree: TreeState,
  tab: BackupTabToOpen,
  opened: ImportedTab,
): TreeState {
  const replaced = replaceTabId(tree, tab.placeholderId, opened.id, {
    url: opened.url,
    loading: !opened.isSuspended,
    suspended: opened.isSuspended,
  });
  const node = replaced.nodes[opened.id];
  if (replaced === tree || node === undefined) {
    return tree;
  }

  return {
    ...replaced,
    nodes: {
      ...replaced.nodes,
      [opened.id]: {
        ...node,
        originalPage: opened.isUnopenablePage
          ? null
          : {
              url: tab.url,
              title: tab.title,
              favIconUrl: tab.favIconUrl,
              shouldReturn: true,
            },
      },
    },
  };
}

/**
 * Insert `actualTab`, which `currentNode` stands for in `currentTree`, into
 * `tree` under its parent in `currentTree`, right after the nearest sibling
 * before it there still under the same parent in `tree`—see
 * `buildBackupRestoreTarget`. Keeps `currentNode`’s own values, e.g. its note.
 */
function insertKeepingCurrentPlace(
  tree: TreeState,
  currentTree: TreeState,
  currentNode: TabNode,
  actualTab: ActualTab,
): TreeState {
  // A parent gone from the window by now (e.g. closed while its
  // `onRemoved` is still queued up) can’t be one. The tab is then promoted
  // in its place the same way as by `removeTab`: under the nearest ancestor
  // still there, among that ancestor’s children, right where the gone one
  // was. Its siblings before it are those before it under the gone parent,
  // preceded by those before the gone parent, and so on up. Pinned tabs
  // never have a parent (see `addTab`).
  const previousSiblingIds: number[] = [];
  let anchorId = currentNode.id;
  let currentParentId = actualTab.pinned ? null : currentNode.parentId;
  for (;;) {
    const currentSiblingIds =
      currentParentId === null
        ? currentTree.rootIds
        : (currentTree.nodes[currentParentId]?.childIds ?? []);
    const anchorIndex = currentSiblingIds.indexOf(anchorId);
    if (anchorIndex !== -1) {
      previousSiblingIds.unshift(...currentSiblingIds.slice(0, anchorIndex));
    }
    if (currentParentId === null || tree.nodes[currentParentId] !== undefined) {
      break;
    }
    anchorId = currentParentId;
    currentParentId = currentTree.nodes[currentParentId]?.parentId ?? null;
  }

  const parent =
    currentParentId === null ? undefined : tree.nodes[currentParentId];
  const parentId = parent?.id ?? null;
  const siblingIds = parent === undefined ? tree.rootIds : parent.childIds;

  const insertAt = findInsertIndex(
    tree,
    siblingIds,
    previousSiblingIds,
    parentId,
    actualTab.pinned,
  );
  const insertedIds = siblingIds.toSpliced(insertAt, 0, actualTab.id);

  const nodes: Record<number, TabNode> = {
    ...tree.nodes,
    [actualTab.id]: {
      ...currentNode,
      url: actualTab.url,
      title: actualTab.title,
      favIconUrl: actualTab.favIconUrl ?? currentNode.favIconUrl,
      pinned: actualTab.pinned,
      loading: actualTab.loading,
      suspended: actualTab.suspended,
      audible: actualTab.audible,
      parentId,
      // Filled in as its children get inserted after it.
      childIds: [],
    },
  };
  if (parent === undefined) {
    return { nodes, rootIds: insertedIds };
  }
  nodes[parent.id] = { ...parent, childIds: insertedIds };
  return { nodes, rootIds: tree.rootIds };
}

/**
 * Where among `siblingIds` (under `parentId` in `tree`) to insert a tab:
 * right after the last of `previousSiblingIds`—its siblings before it in
 * the current tree—that’s among them, or first if none is.
 *
 * Among roots, only one of the same pinned state counts, and “first” means
 * the first of those of the same pinned state, so that pinned tabs stay
 * ahead of the others.
 */
function findInsertIndex(
  tree: TreeState,
  siblingIds: readonly number[],
  previousSiblingIds: readonly number[],
  parentId: number | null,
  isPinned: boolean,
): number {
  const isCandidate = (id: number): boolean => {
    const node = tree.nodes[id];
    return (
      node !== undefined &&
      node.parentId === parentId &&
      (parentId !== null || node.pinned === isPinned)
    );
  };

  const previousId = previousSiblingIds.findLast((id) => isCandidate(id));
  if (previousId !== undefined) {
    const index = siblingIds.indexOf(previousId);
    if (index !== -1) {
      return index + 1;
    }
  }

  if (parentId !== null || isPinned) {
    return 0;
  }
  const lastPinnedIndex = siblingIds.findLastIndex(
    (id) => tree.nodes[id]?.pinned === true,
  );
  return lastPinnedIndex + 1;
}

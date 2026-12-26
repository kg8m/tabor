import {
  addUnmatchedAsRoots,
  applyMatches,
  createRestoreSession,
  matchActualTabs,
  type ActualTab,
} from "./restore";
import { flattenDepthFirst } from "./queries";
import type { TabNode, TreeState } from "./types";

// Restoring a window’s tree to a backup snapshot on request (see
// `handleRestoreBackup`), as opposed to reconciling a saved tree at startup
// (see `restoreTree`). Unlike at startup, the window already has a tree of
// its own, which holds the parent/child relationships of tabs the backup
// doesn’t know, e.g. ones opened since it was taken. Restoring shouldn’t
// break those apart, as they have nothing to do with the backup.

/**
 * `backupTree` applied to the window’s tabs as they stand: its nodes are
 * matched to `actualTabs` by URL the same way as at startup (see
 * `restoreTree`), and laid out in its own tree. Saved nodes with no matching
 * tab are dropped, promoting their children.
 *
 * A tab the backup doesn’t know keeps its parent in `currentTree`, the
 * window’s tree as it stands, whether or not its parent is in the backup:
 * it follows its parent wherever the backup puts it. Among its siblings, it
 * goes right after the nearest one before it in `currentTree` still under
 * the same parent, or first if there’s none. A tab not in `currentTree` at
 * all (e.g. one whose `onCreated` is still queued up) goes where it actually
 * sits in the tab strip, as a root, the same as at startup.
 */
export function restoreBackupTree(
  backupTree: TreeState,
  currentTree: TreeState,
  actualTabs: readonly ActualTab[],
): TreeState {
  const session = createRestoreSession(backupTree);
  const unmatchedActualTabs = matchActualTabs(session, actualTabs);
  let result = applyMatches(backupTree, session.matchedIds, actualTabs);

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

  return addUnmatchedAsRoots(
    result,
    unmatchedActualTabs.filter((tab) => unmatchedById.has(tab.id)),
    actualTabs,
  );
}

/**
 * Insert `actualTab`, which `currentNode` stands for in `currentTree`, into
 * `tree` under its parent in `currentTree`, right after the nearest sibling
 * before it there still under the same parent in `tree`—see
 * `restoreBackupTree`. Keeps `currentNode`’s own values, e.g. its note.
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

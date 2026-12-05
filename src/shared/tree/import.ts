import { getUnopenableReason } from "../unopenable-page";
import type { NestedTab } from "./export-file";
import { addTab } from "./mutations";
import type { TabNode, TreeState } from "./types";

// Building a window’s tree out of nested tabs as they get opened one by one,
// e.g. when importing a tree from a file (see `export-file.ts`). The tabs
// themselves are opened in the background service worker; what’s here only
// decides where each one goes in the tree and what its node holds.

/**
 * A nested tab in the order the tabs are to be opened (depth first, so a
 * parent is always opened before its children), along with the position of
 * its parent in that same order—`null` for a root.
 */
export interface ImportEntry {
  tab: NestedTab;
  parentIndex: number | null;
}

/**
 * `tabs` flattened into the order to open them in—see `ImportEntry`.
 */
export function flattenNestedTabs(tabs: NestedTab[]): ImportEntry[] {
  const entries: ImportEntry[] = [];

  const visit = (tab: NestedTab, parentIndex: number | null): void => {
    const index = entries.length;
    entries.push({ tab, parentIndex });
    for (const child of tab.children) {
      visit(child, index);
    }
  };

  for (const tab of tabs) {
    visit(tab, null);
  }
  return entries;
}

/**
 * The tab ID to add the tab at `index` among `entries` under: its parent’s,
 * or—if its parent couldn’t be opened—the nearest ancestor’s that could,
 * the same way closing a tab promotes its children. `null` if none of its
 * ancestors could be opened (or it has none), to add it as a root.
 * `openedTabIds` maps the index of each tab opened so far to its tab ID.
 */
export function resolveImportParentId(
  entries: readonly ImportEntry[],
  index: number,
  openedTabIds: ReadonlyMap<number, number>,
): number | null {
  let parentIndex = entries[index]?.parentIndex ?? null;
  while (parentIndex !== null) {
    const parentId = openedTabIds.get(parentIndex);
    if (parentId !== undefined) {
      return parentId;
    }
    parentIndex = entries[parentIndex]?.parentIndex ?? null;
  }
  return null;
}

/**
 * A tab just opened for a nested tab, as it actually stands.
 */
export interface ImportedTab {
  id: number;
  // Where the tab actually is, e.g. a login page it got redirected to.
  url: string;
  // Whether it got suspended right after opening, as it normally does, or
  // was left loading, e.g. as its URL took too long to be known.
  isSuspended: boolean;
  // Whether it was opened on the page shown in place of a tab Tabor can’t
  // open (see `unopenable-page.ts`) rather than on its own URL.
  isUnopenablePage: boolean;
}

/**
 * Add `imported`, the tab opened for `tab`, to `tree` under `parentId` (a
 * root for `null`)—as the last child or root, as tabs are opened in order.
 *
 * Its title and favicon are `tab`’s, as a tab suspended right after opening
 * never gets its own from the browser. It also gets `tab`’s URL, title and
 * favicon as its original page, to be taken back there once activated (see
 * `original-page.ts`): it may have been redirected, typically to a login
 * page, and it then gets shown as its original page in the meantime. Not a
 * tab on the unopenable page, though, whose original page can’t be opened.
 *
 * `tab.favIconUrl` is expected to be normalized already (see
 * `normalizeFavIconUrl`).
 */
export function addImportedTab(
  tree: TreeState,
  tab: NestedTab,
  imported: ImportedTab,
  parentId: number | null,
): TreeState {
  const added = addTab(
    tree,
    {
      id: imported.id,
      url: imported.url,
      title: tab.title,
      favIconUrl: tab.favIconUrl,
      pinned: false,
      loading: !imported.isSuspended,
      suspended: imported.isSuspended,
      audible: false,
    },
    parentId,
  );
  const node = added.nodes[imported.id];
  if (node === undefined || node === tree.nodes[imported.id]) {
    return added;
  }

  return {
    ...added,
    nodes: {
      ...added.nodes,
      [imported.id]: {
        ...node,
        note: tab.note,
        originalPage: imported.isUnopenablePage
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
 * `tabs` as a tree, to preview what importing them would add (see
 * `TreePreview`). The nodes get made-up IDs, numbered from 1 in the order
 * the tabs are to be opened, as the actual tabs don’t exist yet.
 */
export function toImportPreviewTree(tabs: NestedTab[]): TreeState {
  const nodes: Record<number, TabNode> = {};
  const rootIds: number[] = [];

  for (const [index, entry] of flattenNestedTabs(tabs).entries()) {
    const id = index + 1;
    const parentId = entry.parentIndex === null ? null : entry.parentIndex + 1;
    nodes[id] = {
      id,
      url: entry.tab.url,
      title: entry.tab.title,
      favIconUrl: entry.tab.favIconUrl,
      parentId,
      childIds: [],
      pinned: false,
      suspended: false,
      loading: false,
      audible: false,
      collapsed: false,
      note: entry.tab.note,
      originalPage: null,
    };
    if (parentId === null) {
      rootIds.push(id);
    } else {
      nodes[parentId]?.childIds.push(id);
    }
  }

  return { nodes, rootIds };
}

/**
 * The number of tabs in `tabs`, including every descendant, known upfront
 * to be opened on the unopenable page rather than on their own URLs (see
 * `getUnopenableReason`). Others may still turn out to be once opened.
 */
export function countUnopenableNestedTabs(tabs: NestedTab[]): number {
  return flattenNestedTabs(tabs).filter(
    (entry) => getUnopenableReason(entry.tab.url) !== undefined,
  ).length;
}

import { describe, expect, it } from "vitest";
import {
  buildBackupRestoreTarget,
  fillPlaceholder,
  findBackupWindowId,
  findMissingBackupNodes,
  getBackupNodeOpenPage,
  withoutPlaceholders,
  type BackupTabToOpen,
} from "./backup-restore";
import type { ActualTab } from "./restore";
import { createNode } from "./test-helpers";
import type { TreeState } from "./types";

function actualTab(overrides: Partial<ActualTab> & { id: number }): ActualTab {
  return {
    url: `https://example.com/${overrides.id}`,
    title: `Tab ${overrides.id}`,
    favIconUrl: undefined,
    pinned: false,
    loading: false,
    suspended: false,
    audible: false,
    ...overrides,
  };
}

function treeOf(urls: string[]): TreeState {
  const nodes = urls.map((url, index) => createNode({ id: index + 1, url }));
  return {
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node])),
    rootIds: nodes.map((node) => node.id),
  };
}

describe("findBackupWindowId", () => {
  const manyUrls = Array.from(
    { length: 100 },
    (_, index) => `https://many-${index}.com`,
  );

  it("finds the window with the same tree ID, even with most of its tabs closed since", () => {
    const windows = {
      100: { tree: treeOf(["https://other.com"]), treeId: "tree-a" },
      200: { tree: treeOf(manyUrls), treeId: "tree-b" },
    };

    const result = findBackupWindowId(windows, "tree-b", [
      actualTab({ id: 1, url: "https://many-0.com" }),
    ]);

    expect(result).toBe(200);
  });

  it("prefers the window with the same tree ID over one whose URLs match better", () => {
    const windows = {
      100: { tree: treeOf(["https://a.com"]), treeId: "tree-a" },
      200: { tree: treeOf(["https://b.com"]), treeId: "tree-b" },
    };

    const result = findBackupWindowId(windows, "tree-b", [
      actualTab({ id: 1, url: "https://a.com" }),
    ]);

    expect(result).toBe(200);
  });

  it("falls back to matching by URL when no window has the same tree ID", () => {
    const windows = {
      100: { tree: treeOf(["https://a.com"]), treeId: "tree-a" },
      200: { tree: treeOf(["https://b.com"]), treeId: "tree-b" },
    };

    const result = findBackupWindowId(windows, "tree-c", [
      actualTab({ id: 1, url: "https://b.com" }),
    ]);

    expect(result).toBe(200);
  });

  it("doesn’t take a missing tree ID on both sides for the same one", () => {
    const windows = {
      100: { tree: treeOf(["https://a.com"]), treeId: undefined },
      200: { tree: treeOf(["https://b.com"]), treeId: undefined },
    };

    const result = findBackupWindowId(windows, undefined, [
      actualTab({ id: 1, url: "https://b.com" }),
    ]);

    expect(result).toBe(200);
  });

  it("returns undefined when neither the tree ID nor the URLs match", () => {
    const windows = {
      100: { tree: treeOf(manyUrls), treeId: undefined },
    };

    const result = findBackupWindowId(windows, "tree-a", [
      actualTab({ id: 1, url: "https://many-0.com" }),
    ]);

    expect(result).toBeUndefined();
  });
});

describe("getBackupNodeOpenPage", () => {
  it("returns the node’s own page when it has no original page", () => {
    const node = createNode({
      id: 100,
      url: "https://a.com",
      title: "A",
      favIconUrl: "https://a.com/favicon.ico",
    });

    expect(getBackupNodeOpenPage(node)).toEqual({
      url: "https://a.com",
      title: "A",
      favIconUrl: "https://a.com/favicon.ico",
    });
  });

  it("returns the node’s original page when it has one", () => {
    const node = createNode({
      id: 100,
      url: "https://a.com/login",
      title: "Login",
      favIconUrl: "https://a.com/login.ico",
      originalPage: {
        url: "https://a.com/inbox",
        title: "Inbox",
        favIconUrl: "https://a.com/inbox.ico",
        shouldReturn: false,
      },
    });

    expect(getBackupNodeOpenPage(node)).toEqual({
      url: "https://a.com/inbox",
      title: "Inbox",
      favIconUrl: "https://a.com/inbox.ico",
    });
  });
});

describe("findMissingBackupNodes", () => {
  it("returns the nodes with no matching tab, depth first", () => {
    // Backup: A(id=100) -> [X(id=300), B(id=200)], Y(id=400), dup B(id=500)
    const backupTree: TreeState = {
      nodes: {
        100: createNode({
          id: 100,
          url: "https://a.com",
          childIds: [300, 200],
        }),
        300: createNode({ id: 300, url: "https://x.com", parentId: 100 }),
        200: createNode({ id: 200, url: "https://b.com", parentId: 100 }),
        400: createNode({ id: 400, url: "https://y.com" }),
        500: createNode({ id: 500, url: "https://b.com" }),
      },
      rootIds: [100, 400, 500],
    };

    const result = findMissingBackupNodes(backupTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.map((node) => node.id)).toEqual([300, 400, 500]);
  });
});

describe("buildBackupRestoreTarget", () => {
  it("lays matched tabs out in the backup’s tree, with their actual state", () => {
    // Backup: B(id=200) -> A(id=100)
    const backupTree: TreeState = {
      nodes: {
        200: createNode({
          id: 200,
          url: "https://b.com",
          childIds: [100],
          note: "memo",
        }),
        100: createNode({ id: 100, url: "https://a.com", parentId: 200 }),
      },
      rootIds: [200],
    };
    // Current: A(id=1), B(id=2)
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com" }),
        2: createNode({ id: 2, url: "https://b.com" }),
      },
      rootIds: [1, 2],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 2, url: "https://b.com", suspended: true }),
    ]);

    expect(result.rootIds).toEqual([2]);
    expect(result.nodes[2]).toEqual(
      createNode({
        id: 2,
        url: "https://b.com",
        title: "Tab 2",
        childIds: [1],
        suspended: true,
        note: "memo",
      }),
    );
    expect(result.nodes[1]?.parentId).toBe(2);
  });

  it("keeps the backup’s nodes with no matching tab in their places as placeholders, numbered depth first", () => {
    // Backup: A(id=100) -> X(id=300) -> [B(id=200), Y(id=400)], Z(id=500)
    const backupTree: TreeState = {
      nodes: {
        100: createNode({ id: 100, url: "https://a.com", childIds: [300] }),
        300: createNode({
          id: 300,
          url: "https://x.com",
          title: "X",
          favIconUrl: "https://x.com/favicon.ico",
          parentId: 100,
          childIds: [200, 400],
          collapsed: true,
          note: "memo",
        }),
        200: createNode({ id: 200, url: "https://b.com", parentId: 300 }),
        400: createNode({ id: 400, url: "https://y.com", parentId: 300 }),
        500: createNode({ id: 500, url: "https://z.com" }),
      },
      rootIds: [100, 500],
    };
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com" }),
        2: createNode({ id: 2, url: "https://b.com" }),
      },
      rootIds: [1, 2],
    };

    const { tree, tabsToOpen } = buildBackupRestoreTarget(
      backupTree,
      currentTree,
      [
        actualTab({ id: 1, url: "https://a.com" }),
        actualTab({ id: 2, url: "https://b.com" }),
      ],
    );

    expect(tree.rootIds).toEqual([1, -3]);
    expect(tree.nodes[1]?.childIds).toEqual([-1]);
    expect(tree.nodes[-1]).toEqual(
      createNode({
        id: -1,
        url: "https://x.com",
        title: "X",
        favIconUrl: "https://x.com/favicon.ico",
        parentId: 1,
        childIds: [2, -2],
        suspended: true,
        collapsed: true,
        note: "memo",
      }),
    );
    expect(tree.nodes[2]?.parentId).toBe(-1);
    expect(tabsToOpen).toEqual([
      {
        placeholderId: -1,
        url: "https://x.com",
        title: "X",
        favIconUrl: "https://x.com/favicon.ico",
        pinned: false,
      },
      {
        placeholderId: -2,
        url: "https://y.com",
        title: "Tab 400",
        favIconUrl: undefined,
        pinned: false,
      },
      {
        placeholderId: -3,
        url: "https://z.com",
        title: "Tab 500",
        favIconUrl: undefined,
        pinned: false,
      },
    ]);
  });

  it("keeps a pinned node with no matching tab among the pinned tabs, to open pinned", () => {
    // Backup: pinned P1(id=900), pinned P2(id=901), A(id=100)
    const backupTree: TreeState = {
      nodes: {
        900: createNode({ id: 900, url: "https://p1.com", pinned: true }),
        901: createNode({ id: 901, url: "https://p2.com", pinned: true }),
        100: createNode({ id: 100, url: "https://a.com" }),
      },
      rootIds: [900, 901, 100],
    };
    const currentTree: TreeState = {
      nodes: {
        8: createNode({ id: 8, url: "https://p2.com", pinned: true }),
        1: createNode({ id: 1, url: "https://a.com" }),
      },
      rootIds: [8, 1],
    };

    const { tree, tabsToOpen } = buildBackupRestoreTarget(
      backupTree,
      currentTree,
      [
        actualTab({ id: 8, url: "https://p2.com", pinned: true }),
        actualTab({ id: 1, url: "https://a.com" }),
      ],
    );

    expect(tree.rootIds).toEqual([-1, 8, 1]);
    expect(tree.nodes[-1]?.pinned).toBe(true);
    expect(tabsToOpen).toMatchObject([{ placeholderId: -1, pinned: true }]);
  });

  it("opens a node with no matching tab on its original page", () => {
    const backupTree: TreeState = {
      nodes: {
        100: createNode({
          id: 100,
          url: "https://a.com/login",
          title: "Login",
          originalPage: {
            url: "https://a.com/inbox",
            title: "Inbox",
            favIconUrl: undefined,
            shouldReturn: false,
          },
        }),
      },
      rootIds: [100],
    };

    const { tree, tabsToOpen } = buildBackupRestoreTarget(
      backupTree,
      { nodes: {}, rootIds: [] },
      [],
    );

    expect(tree.nodes[-1]).toMatchObject({
      url: "https://a.com/inbox",
      title: "Inbox",
    });
    expect(tabsToOpen).toMatchObject([
      { placeholderId: -1, url: "https://a.com/inbox", title: "Inbox" },
    ]);
  });

  it("keeps the current parent/child relationships between tabs the backup doesn’t know", () => {
    const backupTree: TreeState = {
      nodes: { 100: createNode({ id: 100, url: "https://a.com" }) },
      rootIds: [100],
    };
    // Current: A(id=1), U1(id=11) -> U2(id=12)
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com" }),
        11: createNode({ id: 11, childIds: [12] }),
        12: createNode({ id: 12, parentId: 11 }),
      },
      rootIds: [1, 11],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 11 }),
      actualTab({ id: 12 }),
    ]);

    expect(result.rootIds).toEqual([1, 11]);
    expect(result.nodes[11]?.childIds).toEqual([12]);
    expect(result.nodes[12]?.parentId).toBe(11);
  });

  it("keeps a tab the backup doesn’t know under its current parent from the backup, following it", () => {
    // Backup: B(id=200) -> A(id=100), X(id=300, gone)
    const backupTree: TreeState = {
      nodes: {
        200: createNode({ id: 200, url: "https://b.com", childIds: [100] }),
        100: createNode({ id: 100, url: "https://a.com", parentId: 200 }),
      },
      rootIds: [200],
    };
    // Current: A(id=1) -> U1(id=11) -> U2(id=12), B(id=2)
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com", childIds: [11] }),
        11: createNode({ id: 11, parentId: 1, childIds: [12] }),
        12: createNode({ id: 12, parentId: 11 }),
        2: createNode({ id: 2, url: "https://b.com" }),
      },
      rootIds: [1, 2],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 11 }),
      actualTab({ id: 12 }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.rootIds).toEqual([2]);
    expect(result.nodes[2]?.childIds).toEqual([1]);
    expect(result.nodes[1]?.childIds).toEqual([11]);
    expect(result.nodes[11]?.parentId).toBe(1);
    expect(result.nodes[11]?.childIds).toEqual([12]);
  });

  it("places a tab the backup doesn’t know right after its previous sibling", () => {
    // Backup: P(id=900) -> [A(id=100), B(id=200)]
    const backupTree: TreeState = {
      nodes: {
        900: createNode({
          id: 900,
          url: "https://p.com",
          childIds: [100, 200],
        }),
        100: createNode({ id: 100, url: "https://a.com", parentId: 900 }),
        200: createNode({ id: 200, url: "https://b.com", parentId: 900 }),
      },
      rootIds: [900],
    };
    // Current: P(id=9) -> [A(id=1), U(id=11), B(id=2)]
    const currentTree: TreeState = {
      nodes: {
        9: createNode({ id: 9, url: "https://p.com", childIds: [1, 11, 2] }),
        1: createNode({ id: 1, url: "https://a.com", parentId: 9 }),
        11: createNode({ id: 11, parentId: 9 }),
        2: createNode({ id: 2, url: "https://b.com", parentId: 9 }),
      },
      rootIds: [9],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 9, url: "https://p.com" }),
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 11 }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.nodes[9]?.childIds).toEqual([1, 11, 2]);
  });

  it("places a tab the backup doesn’t know after an earlier sibling when its previous one moved elsewhere", () => {
    // Backup: P(id=900) -> [A(id=100)], B(id=200)
    const backupTree: TreeState = {
      nodes: {
        900: createNode({ id: 900, url: "https://p.com", childIds: [100] }),
        100: createNode({ id: 100, url: "https://a.com", parentId: 900 }),
        200: createNode({ id: 200, url: "https://b.com" }),
      },
      rootIds: [900, 200],
    };
    // Current: P(id=9) -> [A(id=1), B(id=2), U(id=11)]
    const currentTree: TreeState = {
      nodes: {
        9: createNode({ id: 9, url: "https://p.com", childIds: [1, 2, 11] }),
        1: createNode({ id: 1, url: "https://a.com", parentId: 9 }),
        2: createNode({ id: 2, url: "https://b.com", parentId: 9 }),
        11: createNode({ id: 11, parentId: 9 }),
      },
      rootIds: [9],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 9, url: "https://p.com" }),
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 2, url: "https://b.com" }),
      actualTab({ id: 11 }),
    ]);

    expect(result.nodes[9]?.childIds).toEqual([1, 11]);
    expect(result.rootIds).toEqual([9, 2]);
  });

  it("places a tab the backup doesn’t know first when none of its previous siblings stayed", () => {
    // Backup: P(id=900) -> [A(id=100)], B(id=200)
    const backupTree: TreeState = {
      nodes: {
        900: createNode({ id: 900, url: "https://p.com", childIds: [100] }),
        100: createNode({ id: 100, url: "https://a.com", parentId: 900 }),
        200: createNode({ id: 200, url: "https://b.com" }),
      },
      rootIds: [900, 200],
    };
    // Current: P(id=9) -> [B(id=2), U(id=11), A(id=1)]
    const currentTree: TreeState = {
      nodes: {
        9: createNode({ id: 9, url: "https://p.com", childIds: [2, 11, 1] }),
        2: createNode({ id: 2, url: "https://b.com", parentId: 9 }),
        11: createNode({ id: 11, parentId: 9 }),
        1: createNode({ id: 1, url: "https://a.com", parentId: 9 }),
      },
      rootIds: [9],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 9, url: "https://p.com" }),
      actualTab({ id: 2, url: "https://b.com" }),
      actualTab({ id: 11 }),
      actualTab({ id: 1, url: "https://a.com" }),
    ]);

    expect(result.nodes[9]?.childIds).toEqual([11, 1]);
  });

  it("places an unpinned root the backup doesn’t know after the pinned tabs when it goes first", () => {
    // Backup: pinned P(id=900), A(id=100)
    const backupTree: TreeState = {
      nodes: {
        900: createNode({ id: 900, url: "https://p.com", pinned: true }),
        100: createNode({ id: 100, url: "https://a.com" }),
      },
      rootIds: [900, 100],
    };
    // Current: U(id=11), pinned P(id=9), A(id=1), as if U’s pinned state
    // changed only just now
    const currentTree: TreeState = {
      nodes: {
        11: createNode({ id: 11 }),
        9: createNode({ id: 9, url: "https://p.com", pinned: true }),
        1: createNode({ id: 1, url: "https://a.com" }),
      },
      rootIds: [11, 9, 1],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 9, url: "https://p.com", pinned: true }),
      actualTab({ id: 11 }),
      actualTab({ id: 1, url: "https://a.com" }),
    ]);

    expect(result.rootIds).toEqual([9, 11, 1]);
  });

  it("doesn’t place an unpinned root the backup doesn’t know right after a pinned one", () => {
    // Backup: pinned P1(id=900), pinned P2(id=901), A(id=100)
    const backupTree: TreeState = {
      nodes: {
        900: createNode({ id: 900, url: "https://p1.com", pinned: true }),
        901: createNode({ id: 901, url: "https://p2.com", pinned: true }),
        100: createNode({ id: 100, url: "https://a.com" }),
      },
      rootIds: [900, 901, 100],
    };
    // Current: pinned P1(id=9), U(id=11), pinned P2(id=8), A(id=1)
    const currentTree: TreeState = {
      nodes: {
        9: createNode({ id: 9, url: "https://p1.com", pinned: true }),
        11: createNode({ id: 11 }),
        8: createNode({ id: 8, url: "https://p2.com", pinned: true }),
        1: createNode({ id: 1, url: "https://a.com" }),
      },
      rootIds: [9, 11, 8, 1],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 9, url: "https://p1.com", pinned: true }),
      actualTab({ id: 8, url: "https://p2.com", pinned: true }),
      actualTab({ id: 11 }),
      actualTab({ id: 1, url: "https://a.com" }),
    ]);

    expect(result.rootIds).toEqual([9, 8, 11, 1]);
  });

  it("promotes tabs the backup doesn’t know in place of their current parent once it’s gone", () => {
    const backupTree: TreeState = {
      nodes: {
        100: createNode({ id: 100, url: "https://a.com" }),
        200: createNode({ id: 200, url: "https://b.com" }),
      },
      rootIds: [100, 200],
    };
    // Current: A(id=1), G(id=5, already closed) -> [U1(id=11), U2(id=12)],
    // B(id=2)
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com" }),
        5: createNode({ id: 5, childIds: [11, 12] }),
        11: createNode({ id: 11, parentId: 5 }),
        12: createNode({ id: 12, parentId: 5 }),
        2: createNode({ id: 2, url: "https://b.com" }),
      },
      rootIds: [1, 5, 2],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 11 }),
      actualTab({ id: 12 }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.rootIds).toEqual([1, 11, 12, 2]);
    expect(result.nodes[11]?.parentId).toBeNull();
    expect(result.nodes[5]).toBeUndefined();
  });

  it("keeps the current values of a tab the backup doesn’t know, with its actual state", () => {
    const backupTree: TreeState = { nodes: {}, rootIds: [] };
    const originalPage = {
      url: "https://u.com/inbox",
      title: "Inbox",
      favIconUrl: undefined,
      shouldReturn: false,
    };
    const currentTree: TreeState = {
      nodes: {
        11: createNode({
          id: 11,
          url: "https://u.com/login",
          favIconUrl: "https://u.com/favicon.ico",
          collapsed: true,
          note: "memo",
          originalPage,
        }),
      },
      rootIds: [11],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({
        id: 11,
        url: "https://u.com/login",
        title: "Login",
        suspended: true,
      }),
    ]);

    expect(result.nodes[11]).toEqual(
      createNode({
        id: 11,
        url: "https://u.com/login",
        title: "Login",
        favIconUrl: "https://u.com/favicon.ico",
        suspended: true,
        collapsed: true,
        note: "memo",
        originalPage,
      }),
    );
  });

  it("places a tab not in the current tree where it actually sits in the tab strip, as a root", () => {
    const backupTree: TreeState = {
      nodes: {
        100: createNode({ id: 100, url: "https://a.com" }),
        200: createNode({ id: 200, url: "https://b.com" }),
      },
      rootIds: [100, 200],
    };
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com" }),
        2: createNode({ id: 2, url: "https://b.com" }),
      },
      rootIds: [1, 2],
    };

    const { tree: result } = buildBackupRestoreTarget(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 3 }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.rootIds).toEqual([1, 3, 2]);
    expect(result.nodes[3]?.parentId).toBeNull();
  });
});

describe("withoutPlaceholders", () => {
  it("removes placeholders, promoting their children in their places", () => {
    // A(id=1) -> X(id=-1) -> [B(id=2), Y(id=-2) -> C(id=3)], Z(id=-3)
    const tree: TreeState = {
      nodes: {
        1: createNode({ id: 1, childIds: [-1] }),
        [-1]: createNode({ id: -1, parentId: 1, childIds: [2, -2] }),
        2: createNode({ id: 2, parentId: -1 }),
        [-2]: createNode({ id: -2, parentId: -1, childIds: [3] }),
        3: createNode({ id: 3, parentId: -2 }),
        [-3]: createNode({ id: -3 }),
      },
      rootIds: [1, -3],
    };

    const result = withoutPlaceholders(tree);

    expect(result).toEqual({
      nodes: {
        1: createNode({ id: 1, childIds: [2, 3] }),
        2: createNode({ id: 2, parentId: 1 }),
        3: createNode({ id: 3, parentId: 1 }),
      },
      rootIds: [1],
    });
  });
});

describe("fillPlaceholder", () => {
  const tabToOpen: BackupTabToOpen = {
    placeholderId: -1,
    url: "https://x.com/inbox",
    title: "Inbox",
    favIconUrl: "https://x.com/favicon.ico",
    pinned: false,
  };
  // A(id=1) -> X(id=-1) -> B(id=2), C(id=3)
  const tree: TreeState = {
    nodes: {
      1: createNode({ id: 1, childIds: [-1, 3] }),
      [-1]: createNode({
        id: -1,
        url: "https://x.com/inbox",
        title: "Inbox",
        favIconUrl: "https://x.com/favicon.ico",
        parentId: 1,
        childIds: [2],
        suspended: true,
        collapsed: true,
        note: "memo",
      }),
      2: createNode({ id: 2, parentId: -1 }),
      3: createNode({ id: 3, parentId: 1 }),
    },
    rootIds: [1],
  };

  it("puts the opened tab in its placeholder’s place, with its page as its original page", () => {
    const result = fillPlaceholder(tree, tabToOpen, {
      id: 10,
      url: "https://x.com/login",
      isSuspended: true,
      isUnopenablePage: false,
    });

    expect(result.nodes[1]?.childIds).toEqual([10, 3]);
    expect(result.nodes[2]?.parentId).toBe(10);
    expect(result.nodes[-1]).toBeUndefined();
    expect(result.nodes[10]).toEqual(
      createNode({
        id: 10,
        url: "https://x.com/login",
        title: "Inbox",
        favIconUrl: "https://x.com/favicon.ico",
        parentId: 1,
        childIds: [2],
        suspended: true,
        collapsed: true,
        note: "memo",
        originalPage: {
          url: "https://x.com/inbox",
          title: "Inbox",
          favIconUrl: "https://x.com/favicon.ico",
          shouldReturn: true,
        },
      }),
    );
  });

  it("leaves a tab still loading as such", () => {
    const result = fillPlaceholder(tree, tabToOpen, {
      id: 10,
      url: "https://x.com/inbox",
      isSuspended: false,
      isUnopenablePage: false,
    });

    expect(result.nodes[10]).toMatchObject({ loading: true, suspended: false });
  });

  it("gives a tab opened on the unopenable page no original page", () => {
    const result = fillPlaceholder(tree, tabToOpen, {
      id: 10,
      url: "chrome-extension://tabor/src/unopenable/index.html",
      isSuspended: true,
      isUnopenablePage: true,
    });

    expect(result.nodes[10]?.originalPage).toBeNull();
  });

  it("returns the tree as it is when the placeholder isn’t there", () => {
    const result = fillPlaceholder(
      tree,
      { ...tabToOpen, placeholderId: -9 },
      {
        id: 10,
        url: "https://x.com/inbox",
        isSuspended: true,
        isUnopenablePage: false,
      },
    );

    expect(result).toBe(tree);
  });
});

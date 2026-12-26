import { describe, expect, it } from "vitest";
import { restoreBackupTree } from "./backup-restore";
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

describe("restoreBackupTree", () => {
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

  it("drops a backup’s node with no matching tab and promotes its children", () => {
    // Backup: A(id=100) -> X(id=300) -> B(id=200)
    const backupTree: TreeState = {
      nodes: {
        100: createNode({ id: 100, url: "https://a.com", childIds: [300] }),
        300: createNode({
          id: 300,
          url: "https://x.com",
          parentId: 100,
          childIds: [200],
        }),
        200: createNode({ id: 200, url: "https://b.com", parentId: 300 }),
      },
      rootIds: [100],
    };
    const currentTree: TreeState = {
      nodes: {
        1: createNode({ id: 1, url: "https://a.com" }),
        2: createNode({ id: 2, url: "https://b.com" }),
      },
      rootIds: [1, 2],
    };

    const result = restoreBackupTree(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.rootIds).toEqual([1]);
    expect(result.nodes[1]?.childIds).toEqual([2]);
    expect(Object.keys(result.nodes)).toHaveLength(2);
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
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

    const result = restoreBackupTree(backupTree, currentTree, [
      actualTab({ id: 1, url: "https://a.com" }),
      actualTab({ id: 3 }),
      actualTab({ id: 2, url: "https://b.com" }),
    ]);

    expect(result.rootIds).toEqual([1, 3, 2]);
    expect(result.nodes[3]?.parentId).toBeNull();
  });
});

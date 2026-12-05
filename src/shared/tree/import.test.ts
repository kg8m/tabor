import { describe, expect, it } from "vitest";
import type { NestedTab } from "./export-file";
import {
  addImportedTab,
  countUnopenableNestedTabs,
  flattenNestedTabs,
  type ImportedTab,
  resolveImportParentId,
  toImportPreviewTree,
} from "./import";
import { createNode } from "./test-helpers";
import type { TreeState } from "./types";

function createNestedTab(
  overrides: Partial<NestedTab> & { url: string },
): NestedTab {
  return {
    title: overrides.url,
    favIconUrl: undefined,
    note: null,
    children: [],
    ...overrides,
  };
}

// a
// ├─ b
// │  └─ c
// └─ d
// e
const TABS = [
  createNestedTab({
    url: "a",
    children: [
      createNestedTab({ url: "b", children: [createNestedTab({ url: "c" })] }),
      createNestedTab({ url: "d" }),
    ],
  }),
  createNestedTab({ url: "e" }),
];

describe("flattenNestedTabs", () => {
  it("orders tabs depth first, each with its parent’s position", () => {
    expect(
      flattenNestedTabs(TABS).map((entry) => [
        entry.tab.url,
        entry.parentIndex,
      ]),
    ).toEqual([
      ["a", null],
      ["b", 0],
      ["c", 1],
      ["d", 0],
      ["e", null],
    ]);
  });

  it("flattens no tabs into nothing", () => {
    expect(flattenNestedTabs([])).toEqual([]);
  });
});

describe("resolveImportParentId", () => {
  const entries = flattenNestedTabs(TABS);

  it("resolves the parent’s tab ID", () => {
    const opened = new Map([
      [0, 100],
      [1, 101],
    ]);
    expect(resolveImportParentId(entries, 2, opened)).toBe(101);
  });

  it("resolves null for a root", () => {
    expect(resolveImportParentId(entries, 4, new Map([[0, 100]]))).toBeNull();
  });

  it("falls back to the nearest ancestor opened when the parent wasn’t", () => {
    // b (index 1) couldn’t be opened.
    expect(resolveImportParentId(entries, 2, new Map([[0, 100]]))).toBe(100);
  });

  it("resolves null when no ancestor was opened", () => {
    expect(resolveImportParentId(entries, 2, new Map())).toBeNull();
  });
});

describe("addImportedTab", () => {
  const tab = createNestedTab({
    url: "https://example.com/a",
    title: "A",
    favIconUrl: "https://example.com/a.ico",
    note: "Note",
  });
  const imported: ImportedTab = {
    id: 10,
    url: "https://example.com/a",
    isSuspended: true,
    isUnopenablePage: false,
  };
  const tree: TreeState = {
    nodes: {
      1: createNode({ id: 1, pinned: true }),
      2: createNode({ id: 2 }),
    },
    rootIds: [1, 2],
  };

  it("adds the tab as the last root, with the file’s values", () => {
    const updated = addImportedTab(tree, tab, imported, null);

    expect(updated.rootIds).toEqual([1, 2, 10]);
    expect(updated.nodes[10]).toEqual(
      createNode({
        id: 10,
        url: "https://example.com/a",
        title: "A",
        favIconUrl: "https://example.com/a.ico",
        suspended: true,
        note: "Note",
        originalPage: {
          url: "https://example.com/a",
          title: "A",
          favIconUrl: "https://example.com/a.ico",
          shouldReturn: true,
        },
      }),
    );
  });

  it("adds the tab as the last child of its parent", () => {
    const withChild: TreeState = {
      nodes: {
        ...tree.nodes,
        2: createNode({ id: 2, childIds: [3] }),
        3: createNode({ id: 3, parentId: 2 }),
      },
      rootIds: [1, 2],
    };

    const updated = addImportedTab(withChild, tab, imported, 2);

    expect(updated.nodes[2]?.childIds).toEqual([3, 10]);
    expect(updated.nodes[10]?.parentId).toBe(2);
  });

  it("keeps where a redirected tab actually is, with the file’s page as its original page", () => {
    const updated = addImportedTab(
      tree,
      tab,
      { ...imported, url: "https://example.com/login" },
      null,
    );

    expect(updated.nodes[10]).toMatchObject({
      url: "https://example.com/login",
      title: "A",
      originalPage: { url: "https://example.com/a", shouldReturn: true },
    });
  });

  it("marks a tab left loading as loading rather than suspended", () => {
    const updated = addImportedTab(
      tree,
      tab,
      { ...imported, isSuspended: false },
      null,
    );

    expect(updated.nodes[10]).toMatchObject({
      suspended: false,
      loading: true,
    });
  });

  it("gives a tab on the unopenable page no original page", () => {
    const updated = addImportedTab(
      tree,
      tab,
      {
        ...imported,
        url: "chrome-extension://abc/page",
        isUnopenablePage: true,
      },
      null,
    );

    expect(updated.nodes[10]).toMatchObject({
      url: "chrome-extension://abc/page",
      title: "A",
      note: "Note",
      originalPage: null,
    });
  });

  it("leaves a tab already in the tree alone", () => {
    const updated = addImportedTab(tree, tab, { ...imported, id: 2 }, null);

    expect(updated).toBe(tree);
  });
});

describe("toImportPreviewTree", () => {
  it("numbers the tabs from 1 depth first, keeping their tree", () => {
    const tree = toImportPreviewTree(TABS);

    expect(tree.rootIds).toEqual([1, 5]);
    expect(
      Object.values(tree.nodes).map((node) => [
        node.id,
        node.url,
        node.parentId,
        node.childIds,
      ]),
    ).toEqual([
      [1, "a", null, [2, 4]],
      [2, "b", 1, [3]],
      [3, "c", 2, []],
      [4, "d", 1, []],
      [5, "e", null, []],
    ]);
  });

  it("gives each node the tab’s values, expanded and unpinned", () => {
    const tree = toImportPreviewTree([
      createNestedTab({
        url: "https://example.com/a",
        title: "A",
        favIconUrl: "https://example.com/a.ico",
        note: "Note",
      }),
    ]);

    expect(tree.nodes[1]).toEqual(
      createNode({
        id: 1,
        url: "https://example.com/a",
        title: "A",
        favIconUrl: "https://example.com/a.ico",
        note: "Note",
      }),
    );
  });

  it("makes no tabs into an empty tree", () => {
    expect(toImportPreviewTree([])).toEqual({ nodes: {}, rootIds: [] });
  });
});

describe("countUnopenableNestedTabs", () => {
  it("counts the tabs known upfront to be unopenable, descendants included", () => {
    const child = createNestedTab({ url: "javascript:void(0)" });
    const tabs = [
      createNestedTab({ url: "https://example.com/", children: [child] }),
      createNestedTab({ url: "chrome://crash" }),
      createNestedTab({ url: "vivaldi://settings" }),
    ];

    expect(countUnopenableNestedTabs(tabs)).toBe(2);
  });
});

import { describe, expect, it } from "vitest";
import {
  countNestedTabs,
  createTreeFile,
  getTreeFileName,
  type NestedTab,
  parseTreeFile,
  toNestedTabs,
} from "./export-file";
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

describe("toNestedTabs", () => {
  it("nests children under their parents, in sibling order", () => {
    // A
    // ├─ B
    // │  └─ C
    // └─ D
    // E
    const tree: TreeState = {
      nodes: {
        1: createNode({ id: 1, childIds: [2, 4] }),
        2: createNode({ id: 2, parentId: 1, childIds: [3] }),
        3: createNode({ id: 3, parentId: 2 }),
        4: createNode({ id: 4, parentId: 1 }),
        5: createNode({ id: 5 }),
      },
      rootIds: [1, 5],
    };

    const toShape = (tabs: NestedTab[]): unknown[] =>
      tabs.map((tab) => [tab.title, toShape(tab.children)]);
    expect(toShape(toNestedTabs(tree))).toEqual([
      [
        "Tab 1",
        [
          ["Tab 2", [["Tab 3", []]]],
          ["Tab 4", []],
        ],
      ],
      ["Tab 5", []],
    ]);
  });

  it("puts pinned tabs first, in native order, as regular tabs", () => {
    const tree: TreeState = {
      nodes: {
        1: createNode({ id: 1, pinned: true }),
        2: createNode({ id: 2, pinned: true }),
        3: createNode({ id: 3 }),
      },
      rootIds: [1, 2, 3],
    };

    expect(toNestedTabs(tree).map((tab) => tab.title)).toEqual([
      "Tab 1",
      "Tab 2",
      "Tab 3",
    ]);
  });

  it("carries over only the URL, title, favicon URL and note", () => {
    const tree: TreeState = {
      nodes: {
        1: createNode({
          id: 1,
          url: "https://example.com/a",
          title: "A",
          favIconUrl: "https://example.com/favicon.ico",
          note: "Read later",
          pinned: true,
          suspended: true,
          loading: true,
          audible: true,
          collapsed: true,
        }),
      },
      rootIds: [1],
    };

    expect(toNestedTabs(tree)).toEqual([
      {
        url: "https://example.com/a",
        title: "A",
        favIconUrl: "https://example.com/favicon.ico",
        note: "Read later",
        children: [],
      },
    ]);
  });

  it("uses the original page of a tab away from it", () => {
    const tree: TreeState = {
      nodes: {
        1: createNode({
          id: 1,
          url: "https://example.com/login",
          title: "Log in",
          favIconUrl: "https://example.com/login.ico",
          originalPage: {
            url: "https://example.com/a",
            title: "A",
            favIconUrl: "https://example.com/a.ico",
            shouldReturn: true,
          },
        }),
      },
      rootIds: [1],
    };

    expect(toNestedTabs(tree)).toMatchObject([
      {
        url: "https://example.com/a",
        title: "A",
        favIconUrl: "https://example.com/a.ico",
      },
    ]);
  });

  it("uses the tab’s own page for a tab already on its original page", () => {
    const tree: TreeState = {
      nodes: {
        1: createNode({
          id: 1,
          url: "https://example.com/a",
          title: "A (loaded)",
          originalPage: {
            url: "https://example.com/a",
            title: "A",
            favIconUrl: undefined,
            shouldReturn: false,
          },
        }),
      },
      rootIds: [1],
    };

    expect(toNestedTabs(tree)[0]?.title).toBe("A (loaded)");
  });

  it("stops at a node it has already visited", () => {
    const tree: TreeState = {
      nodes: {
        1: createNode({ id: 1, childIds: [2] }),
        2: createNode({ id: 2, parentId: 1, childIds: [1] }),
      },
      rootIds: [1],
    };

    expect(countNestedTabs(toNestedTabs(tree))).toBe(2);
  });
});

describe("createTreeFile", () => {
  it("wraps the nested tabs with the format, version and export time", () => {
    const tree: TreeState = {
      nodes: { 1: createNode({ id: 1 }) },
      rootIds: [1],
    };

    expect(createTreeFile(tree, new Date("2026-11-23T00:22:00.000Z"))).toEqual({
      format: "tabor-tree",
      version: 1,
      exportedAt: "2026-11-23T00:22:00.000Z",
      tabs: toNestedTabs(tree),
    });
  });

  it("round-trips through JSON and parseTreeFile", () => {
    const tree: TreeState = {
      nodes: {
        1: createNode({ id: 1, childIds: [2], note: "Note" }),
        2: createNode({
          id: 2,
          parentId: 1,
          favIconUrl: "data:image/png;base64,AAAA",
        }),
      },
      rootIds: [1],
    };

    const file = createTreeFile(tree, new Date());
    expect(parseTreeFile(JSON.stringify(file))).toEqual({
      ok: true,
      tabs: file.tabs,
    });
  });
});

describe("getTreeFileName", () => {
  it("names the file after the local date and time", () => {
    expect(getTreeFileName(new Date(2026, 0, 2, 3, 4, 59))).toBe(
      "tabor-tree-20260102-0304.json",
    );
  });
});

describe("parseTreeFile", () => {
  const toText = (tabs: unknown, overrides: object = {}): string =>
    JSON.stringify({
      format: "tabor-tree",
      version: 1,
      exportedAt: "2026-11-23T00:22:00.000Z",
      tabs,
      ...overrides,
    });

  it("reads nested tabs", () => {
    const tabs = [
      createNestedTab({
        url: "https://example.com/a",
        favIconUrl: "https://example.com/favicon.ico",
        note: "Note",
        children: [createNestedTab({ url: "https://example.com/b" })],
      }),
    ];

    expect(parseTreeFile(toText(tabs))).toEqual({ ok: true, tabs });
  });

  it("reads a file with no tabs", () => {
    expect(parseTreeFile(toText([]))).toEqual({ ok: true, tabs: [] });
  });

  it("treats a missing or null favicon URL and note as none", () => {
    const text = toText([
      { url: "https://example.com/a", title: "A", children: [] },
      {
        url: "https://example.com/b",
        title: "B",
        favIconUrl: null,
        note: null,
        children: [],
      },
    ]);

    expect(parseTreeFile(text)).toEqual({
      ok: true,
      tabs: [
        createNestedTab({ url: "https://example.com/a", title: "A" }),
        createNestedTab({ url: "https://example.com/b", title: "B" }),
      ],
    });
  });

  it("treats a blank note as none", () => {
    const text = toText([
      { url: "https://example.com/a", title: "A", note: " ", children: [] },
    ]);

    expect(parseTreeFile(text)).toMatchObject({
      ok: true,
      tabs: [{ note: null }],
    });
  });

  it("ignores fields it doesn’t know", () => {
    const text = toText(
      [
        {
          url: "https://example.com/a",
          title: "A",
          pinned: true,
          children: [],
        },
      ],
      { extra: true },
    );

    expect(parseTreeFile(text)).toEqual({
      ok: true,
      tabs: [createNestedTab({ url: "https://example.com/a", title: "A" })],
    });
  });

  it("fails on text that isn’t JSON", () => {
    expect(parseTreeFile("{")).toEqual({ ok: false, error: "invalidJson" });
  });

  it.each([
    ["a non-object", "[]"],
    ["a missing format", JSON.stringify({ version: 1, tabs: [] })],
    ["another format", toText([], { format: "other" })],
  ])("fails on %s as an unknown format", (_, text) => {
    expect(parseTreeFile(text)).toEqual({ ok: false, error: "unknownFormat" });
  });

  it.each([
    ["a missing version", toText([], { version: undefined })],
    ["a newer version", toText([], { version: 2 })],
    ["a version as a string", toText([], { version: "1" })],
  ])("fails on %s as an unsupported version", (_, text) => {
    expect(parseTreeFile(text)).toEqual({
      ok: false,
      error: "unsupportedVersion",
    });
  });

  const validTab = { url: "https://example.com/a", title: "A", children: [] };

  it.each([
    ["missing tabs", toText(undefined)],
    ["tabs that aren’t an array", toText({})],
    ["a tab that isn’t an object", toText([null])],
    ["a missing URL", toText([{ ...validTab, url: undefined }])],
    ["a URL that isn’t a string", toText([{ ...validTab, url: 1 }])],
    ["a missing title", toText([{ ...validTab, title: undefined }])],
    ["a title that isn’t a string", toText([{ ...validTab, title: 1 }])],
    ["missing children", toText([{ ...validTab, children: undefined }])],
    ["children that aren’t an array", toText([{ ...validTab, children: {} }])],
    [
      "a favicon URL that isn’t a string",
      toText([{ ...validTab, favIconUrl: 1 }]),
    ],
    ["a note that isn’t a string", toText([{ ...validTab, note: 1 }])],
    [
      "an invalid tab deep in a subtree",
      toText([{ ...validTab, children: [{ ...validTab, url: undefined }] }]),
    ],
  ])("fails on %s as an invalid tab", (_, text) => {
    expect(parseTreeFile(text)).toEqual({ ok: false, error: "invalidTab" });
  });
});

describe("countNestedTabs", () => {
  it("counts every tab, including descendants", () => {
    const tabs = [
      createNestedTab({
        url: "a",
        children: [
          createNestedTab({
            url: "b",
            children: [createNestedTab({ url: "c" })],
          }),
          createNestedTab({ url: "d" }),
        ],
      }),
      createNestedTab({ url: "e" }),
    ];

    expect(countNestedTabs(tabs)).toBe(5);
  });

  it("counts no tabs as zero", () => {
    expect(countNestedTabs([])).toBe(0);
  });
});

import { getOriginalPageToShow } from "./original-page";
import { getChildren, getPinnedNodes, getUnpinnedRootNodes } from "./queries";
import type { TabNode, TreeState } from "./types";

// Exporting a window’s tree to a file and reading it back, to bring the tabs
// and their tree over to another browser profile or computer.

/**
 * A tab to open along with its subtree—only what’s worth carrying over to
 * another environment, with no tab IDs or transient state (pinned,
 * collapsed, suspended, etc.). Kept independent of the file format so that
 * opening tabs from a backup can use it too.
 */
export interface NestedTab {
  url: string;
  title: string;
  favIconUrl: string | undefined;
  note: string | null;
  children: NestedTab[];
}

export const TREE_FILE_FORMAT = "tabor-tree";
export const TREE_FILE_VERSION = 1;

/**
 * The content of an exported file. `format` and `version` tell it apart
 * from other JSON files and from future versions of this format.
 */
export interface TreeFile {
  format: typeof TREE_FILE_FORMAT;
  version: typeof TREE_FILE_VERSION;
  exportedAt: string;
  tabs: NestedTab[];
}

/**
 * Why a file couldn’t be read as an exported tree.
 */
export type TreeFileError =
  "invalidJson" | "unknownFormat" | "unsupportedVersion" | "invalidTab";

/**
 * The tabs read from an exported file, or why they couldn’t be.
 */
export type ParseTreeFileResult =
  { ok: true; tabs: NestedTab[] } | { ok: false; error: TreeFileError };

/**
 * `tree` as nested tabs: pinned tabs first, in the native tab bar’s order,
 * followed by the regular tree. Pinned tabs come out as regular ones, so
 * that importing them puts every imported tab in one place, after the
 * existing tabs, rather than splitting them between the end of the pinned
 * tabs and the end of the regular ones.
 *
 * A tab away from its original page (see `getOriginalPageToShow`) comes out
 * as that page, the same as the side panel shows it.
 *
 * Guards against revisiting a node the same way `flattenDepthFirst` does.
 */
export function toNestedTabs(tree: TreeState): NestedTab[] {
  const visited = new Set<number>();

  const convert = (node: TabNode): NestedTab | undefined => {
    if (visited.has(node.id)) {
      return undefined;
    }
    visited.add(node.id);

    const page = getOriginalPageToShow(node) ?? node;
    return {
      url: page.url,
      title: page.title,
      favIconUrl: page.favIconUrl,
      note: node.note,
      children: convertAll(getChildren(tree, node.id)),
    };
  };

  const convertAll = (nodes: TabNode[]): NestedTab[] =>
    nodes
      .map((node) => convert(node))
      .filter((tab): tab is NestedTab => tab !== undefined);

  return convertAll([...getPinnedNodes(tree), ...getUnpinnedRootNodes(tree)]);
}

/**
 * The file content to export `tree` as, exported at `exportedAt`.
 */
export function createTreeFile(tree: TreeState, exportedAt: Date): TreeFile {
  return {
    format: TREE_FILE_FORMAT,
    version: TREE_FILE_VERSION,
    exportedAt: exportedAt.toISOString(),
    tabs: toNestedTabs(tree),
  };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * The name to save a file exported at `exportedAt` as, in local time:
 * `tabor-tree-YYYYMMDD-HHMM.json`.
 */
export function getTreeFileName(exportedAt: Date): string {
  const date = `${exportedAt.getFullYear()}${pad(exportedAt.getMonth() + 1)}${pad(exportedAt.getDate())}`;
  const time = `${pad(exportedAt.getHours())}${pad(exportedAt.getMinutes())}`;
  return `tabor-tree-${date}-${time}.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `value` as a nested tab, or `undefined` if it (or any tab in its subtree)
 * isn’t one. `url`, `title` and `children` are required; `favIconUrl` and
 * `note` are optional, a missing (or `null`) one meaning there’s none, but
 * must be strings when present. An empty note counts as none, the same as
 * one cleared in the note editor.
 */
function parseNestedTab(value: unknown): NestedTab | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { url, title, favIconUrl, note, children } = value;
  if (
    typeof url !== "string" ||
    typeof title !== "string" ||
    !(favIconUrl == null || typeof favIconUrl === "string") ||
    !(note == null || typeof note === "string") ||
    !Array.isArray(children)
  ) {
    return undefined;
  }

  const parsedChildren = parseNestedTabs(children);
  if (parsedChildren === undefined) {
    return undefined;
  }

  return {
    url,
    title,
    favIconUrl: favIconUrl ?? undefined,
    note: note == null || note.trim() === "" ? null : note,
    children: parsedChildren,
  };
}

function parseNestedTabs(values: unknown[]): NestedTab[] | undefined {
  const tabs: NestedTab[] = [];
  for (const value of values) {
    const tab = parseNestedTab(value);
    if (tab === undefined) {
      return undefined;
    }
    tabs.push(tab);
  }
  return tabs;
}

/**
 * Read an exported file’s content `text`, failing as a whole—with no tabs
 * at all—if anything in it is off, rather than opening whatever part of it
 * could be read. A file with no tabs isn’t a failure; see
 * `countNestedTabs`.
 */
export function parseTreeFile(text: string): ParseTreeFileResult {
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalidJson" };
  }

  if (!isRecord(content) || content.format !== TREE_FILE_FORMAT) {
    return { ok: false, error: "unknownFormat" };
  }
  if (content.version !== TREE_FILE_VERSION) {
    return { ok: false, error: "unsupportedVersion" };
  }

  const tabs = Array.isArray(content.tabs)
    ? parseNestedTabs(content.tabs)
    : undefined;
  return tabs === undefined
    ? { ok: false, error: "invalidTab" }
    : { ok: true, tabs };
}

/**
 * The number of tabs in `tabs`, including every descendant.
 */
export function countNestedTabs(tabs: NestedTab[]): number {
  return tabs.reduce(
    (count, tab) => count + 1 + countNestedTabs(tab.children),
    0,
  );
}

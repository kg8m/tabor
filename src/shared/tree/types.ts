/**
 * A single tab as tracked in the tree—the persisted, cross-context
 * representation a `chrome.tabs.Tab` gets normalized into.
 */
export interface TabNode {
  id: number;
  url: string;
  title: string;
  favIconUrl: string | undefined;
  parentId: number | null;
  childIds: number[];
  pinned: boolean;
  suspended: boolean;
  loading: boolean;
  audible: boolean;
  collapsed: boolean;
  note: string | null;
  // The page this tab was on when it was last suspended, kept until the tab
  // makes it back there—`null` if there’s none to keep. See
  // `original-page.ts`.
  originalPage: OriginalPage | null;
}

/**
 * The page a tab was on when it got suspended, remembered in case reloading
 * it later lands somewhere else instead—typically a login page, when a
 * suspended tab on a page behind a login is reloaded (e.g. by Chrome after
 * a browser restart) after its session has expired.
 */
export interface OriginalPage {
  url: string;
  title: string;
  favIconUrl: string | undefined;
  // Whether to take the tab back to `url` the next time it’s activated (if
  // it isn’t there already). See `original-page.ts` for when it’s set and
  // cleared.
  shouldReturn: boolean;
}

/**
 * The full tree for one window: every node keyed by tab id, plus the ids of
 * its root-level nodes in display order.
 */
export interface TreeState {
  nodes: Record<number, TabNode>;
  rootIds: number[];
}

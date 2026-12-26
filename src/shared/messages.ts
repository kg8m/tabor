import type { NestedTab } from "./tree/export-file";
import type { DropTarget } from "./tree/mutations";

/**
 * Messages sent from the side panel to the background service worker for UI-
 * driven tree changes that don’t originate from a `chrome.tabs`/`chrome.
 * windows` event (e.g. toggling a node’s collapsed state, or a drag-and-drop
 * move).
 */
export interface ToggleCollapsedMessage {
  type: "toggleCollapsed";
  tabId: number;
}

/**
 * Move one or more tabs (a single-node drag, or a multi-selection dragged
 * together) to a new position—see `moveNode`/`moveNodes`.
 */
export interface MoveNodeMessage {
  type: "moveNode";
  // A single tab ID for a single-node drag, or several for dragging a
  // multi-selection together.
  tabIds: number[];
  target: DropTarget;
}

/**
 * Restore a window’s tree to one of the windows in a previously saved backup
 * snapshot, opening its tabs missing from the window (see
 * `handleRestoreBackup`).
 * Answered with an `OpenTabsResult` once done, and with `undefined` if it
 * fails altogether; `OpenTabsProgressMessage`s report how far it has got in
 * the meantime.
 */
export interface RestoreBackupMessage {
  type: "restoreBackup";
  windowId: number;
  timestamp: number;
  // Which of the backup’s windows to restore, by its key in
  // `BackupSnapshot.windows`. Not the ID of any window open now.
  backupWindowId: number;
}

/**
 * Declares tabs the side panel is about to close (see `pending-close.ts`),
 * sent before the corresponding `chrome.tabs.remove` call so the background
 * can resolve the next focus target as soon as they’ve all closed, instead
 * of falling back to debouncing an unregistered close.
 */
export interface RegisterPendingCloseMessage {
  type: "registerPendingClose";
  windowId: number;
  tabIds: number[];
}

/**
 * Set or clear a tab’s note (`null` clears it).
 */
export interface UpdateNoteMessage {
  type: "updateNote";
  tabId: number;
  note: string | null;
}

/**
 * Forget the original pages of tabs in a window (see `forgetOriginalPages`).
 */
export interface ForgetOriginalPagesMessage {
  type: "forgetOriginalPages";
  windowId: number;
  tabIds: number[];
}

/**
 * Declares tabs the side panel is about to move together to another window
 * (see `ContextMenu`’s “Move tab(s)/tree(s) to window”), sent before the
 * corresponding `chrome.tabs.move`/`chrome.windows.create` calls—see
 * `pending-tree-move.ts`.
 */
export interface RegisterPendingTreeMoveMessage {
  type: "registerPendingTreeMove";
  windowId: number;
  tabIds: number[];
}

/**
 * Remove the saved trees of windows that are no longer open (see
 * `selectOrphanedTreeIds`). Any tree in `treeIds` that an open window holds
 * by the time this is handled is left alone.
 */
export interface RemoveSavedTreesMessage {
  type: "removeSavedTrees";
  treeIds: string[];
}

/**
 * Open `tabs` in a window, at the end of its tree, along with their tree
 * (see `handleImportTree`). Answered with an `OpenTabsResult` once done,
 * and with `undefined` if it fails altogether; `OpenTabsProgressMessage`s
 * report how far it has got in the meantime.
 */
export interface ImportTreeMessage {
  type: "importTree";
  windowId: number;
  tabs: NestedTab[];
}

/**
 * How opening tabs one by one turned out, for importing a tree or restoring
 * a backup (see `ImportTreeMessage` and `RestoreBackupMessage`).
 */
export interface OpenTabsResult {
  // How many tabs were to be opened, including every descendant.
  totalCount: number;
  // How many tabs were opened, including those on the unopenable page.
  openedCount: number;
  // How many of `openedCount` were opened on the page shown in place of a
  // tab Tabor can’t open (see `unopenable-page.ts`).
  unopenablePageCount: number;
  // Whether opening tabs stopped partway, as the window went away.
  isAborted: boolean;
}

/**
 * The discriminated union of every message the side panel can send the
 * background service worker (see `chrome.runtime.onMessage` in
 * `src/background/index.ts`).
 */
export type TaborMessage =
  | ToggleCollapsedMessage
  | MoveNodeMessage
  | RestoreBackupMessage
  | RegisterPendingCloseMessage
  | UpdateNoteMessage
  | ForgetOriginalPagesMessage
  | RegisterPendingTreeMoveMessage
  | RemoveSavedTreesMessage
  | ImportTreeMessage;

/**
 * Sent from the background service worker to the side panel after each tab
 * it’s to open one by one, for an `ImportTreeMessage` or a
 * `RestoreBackupMessage`, whether or not it could be opened.
 */
export interface OpenTabsProgressMessage {
  type: "openTabsProgress";
  windowId: number;
  processedCount: number;
  totalCount: number;
}

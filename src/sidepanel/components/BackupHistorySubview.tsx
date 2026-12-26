import { useEffect, useRef, useState } from "react";
import type {
  OpenTabsProgressMessage,
  OpenTabsResult,
  TaborMessage,
} from "../../shared/messages";
import { BACKUP_KEY_PREFIX } from "../../shared/storage-keys";
import { isTaborOwnTab, toActualTab } from "../../shared/tabs";
import { loadAllBackups, type BackupSnapshot } from "../../shared/tree/backup";
import {
  findBackupWindowId,
  findMissingBackupNodes,
  getBackupNodeOpenPage,
} from "../../shared/tree/backup-restore";
import {
  getPinnedNodes,
  getUnpinnedRootNodes,
} from "../../shared/tree/queries";
import type { ActualTab } from "../../shared/tree/restore";
import { loadTreeIdForWindow } from "../../shared/tree/storage";
import type { TreeState } from "../../shared/tree/types";
import { getUnopenableReason } from "../../shared/unopenable-page";
import { formatTimestamp } from "../format";
import {
  describeOpenTabsResult,
  describeUnopenableTabsToOpen,
  formatTabCount,
} from "../open-tabs-result";
import { SubviewFrame } from "./SubviewFrame";
import { TreePreview } from "./TreePreview";

interface BackupHistorySubviewProps {
  windowId: number | undefined;
  onClose: () => void;
}

/**
 * What to call one of a backup’s windows when choosing among them: how many
 * tabs it has, and the title of its first tab. An unpinned one if there’s
 * any, as pinned tabs are more likely to be alike across windows.
 */
function describeBackupWindow(tree: TreeState): string {
  const tabCount = formatTabCount(Object.keys(tree.nodes).length);
  const [firstNode] = [...getUnpinnedRootNodes(tree), ...getPinnedNodes(tree)];
  if (firstNode === undefined) {
    return tabCount;
  }
  const page = getBackupNodeOpenPage(firstNode);
  return `${tabCount}: ${page.title || page.url}`;
}

/**
 * Lists every saved backup snapshot (newest first), lets the current
 * window’s tree at a chosen point be previewed, and restores it on request.
 * Reading the snapshots directly via `loadAllBackups` rather than through
 * the background service worker: `chrome.storage` is available in every
 * extension context, so there’s nothing background-only about a read.
 * Reloads whenever a backup is saved or removed, like `SavedTreesSubview`.
 * Restoring goes through the background service worker instead (see
 * `restoreBackup` message), since only it holds the live in-memory tree
 * store `setTree` needs to update in place, and it alone can safely
 * re-sync the native tab order afterward.
 *
 * The backup’s window that seems to be this one (see `findBackupWindowId`) is
 * chosen upfront, but any other can be chosen instead, e.g. one closed since
 * whose tabs are to be reopened here. With none that seems to be this one,
 * one has to be chosen before restoring.
 *
 * The preview sets apart the backup’s tabs missing from this window, which
 * restoring is to open, and tells how many there are. With none to open,
 * restoring takes no time, so this subview closes right away as it’s
 * started. Otherwise it stays open, showing how far it has got and then
 * how it turned out, the same as `ExportImportSubview` does for importing.
 * Closing it midway doesn’t stop restoring, only how it turned out goes
 * unshown.
 */
export function BackupHistorySubview({
  windowId,
  onClose,
}: BackupHistorySubviewProps) {
  /**
   * Where restoring stands:
   * - `idle`: not started, so a backup can be chosen
   * - `restoring`: the backup’s missing tabs are being opened,
   *   `processedCount` of `totalCount` so far
   * - `done`: they’ve been opened, as `result` tells, or `undefined` if
   *   restoring failed altogether
   */
  type RestoreState =
    | { step: "idle" }
    | { step: "restoring"; processedCount: number; totalCount: number }
    | { step: "done"; result: OpenTabsResult | undefined };

  const [restoreState, setRestoreState] = useState<RestoreState>({
    step: "idle",
  });
  const isIdle = restoreState.step === "idle";
  const isRestoring = restoreState.step === "restoring";
  const [backups, setBackups] = useState<BackupSnapshot[] | undefined>(
    undefined,
  );
  const [selectedTimestamp, setSelectedTimestamp] = useState<number | null>(
    null,
  );
  // The window chosen by hand among a backup’s, along with that backup: the
  // choice only applies to it, as another may key the same window
  // differently (see `BackupSnapshot`).
  const [chosenWindow, setChosenWindow] = useState<
    { timestamp: number; backupWindowId: number } | undefined
  >(undefined);
  // This window’s tabs and tree ID, used to find which of a backup’s windows
  // is actually this one (see `findBackupWindowId`).
  const [actualTabs, setActualTabs] = useState<ActualTab[] | undefined>(
    undefined,
  );
  const [treeId, setTreeId] = useState<string | undefined>(undefined);
  const itemElements = useRef(new Map<number, HTMLLIElement>());
  const listElement = useRef<HTMLUListElement>(null);
  const previewElement = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selectedTimestamp === null) {
      return;
    }
    itemElements.current.get(selectedTimestamp)?.scrollIntoView({
      block: "nearest",
    });
  }, [selectedTimestamp]);

  useEffect(() => {
    // JSX’s `autoFocus` prop isn’t reliable here: this panel mounts from a
    // click on the history button in `App.tsx`, and that button keeps the
    // browser’s default click-to-focus outcome unless focus is moved away
    // from it explicitly, after the DOM has actually committed.
    listElement.current?.focus();
  }, []);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      const loaded = await loadAllBackups();
      loaded.sort((a, b) => b.timestamp - a.timestamp);
      if (isCancelled) {
        return;
      }
      setBackups(loaded);
      // Drop the selection once its backup is gone (e.g. thinned out by
      // `selectBackupTimestampsToKeep`).
      setSelectedTimestamp((current) =>
        current !== null &&
        loaded.some((backup) => backup.timestamp === current)
          ? current
          : null,
      );
    }

    // Reloads as the periodic alarm saves a new snapshot or thins out old
    // ones, so the list stays current while this subview is open.
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
    ): void => {
      if (
        Object.keys(changes).some((key) => key.startsWith(BACKUP_KEY_PREFIX))
      ) {
        void load();
      }
    };

    void load();
    chrome.storage.local.onChanged.addListener(listener);

    return () => {
      isCancelled = true;
      chrome.storage.local.onChanged.removeListener(listener);
    };
  }, []);

  useEffect(() => {
    if (windowId === undefined) {
      return;
    }

    let isCancelled = false;

    async function load(id: number) {
      const [tabs, loadedTreeId] = await Promise.all([
        chrome.tabs.query({ windowId: id }),
        loadTreeIdForWindow(id),
      ]);
      if (isCancelled) {
        return;
      }
      setActualTabs(
        tabs
          .filter((tab) => !isTaborOwnTab(tab))
          .map((tab) => toActualTab(tab)),
      );
      setTreeId(loadedTreeId);
    }
    void load(windowId);

    return () => {
      isCancelled = true;
    };
  }, [windowId]);

  useEffect(() => {
    if (!isRestoring) {
      return;
    }

    const listener = (message: OpenTabsProgressMessage): void => {
      if (
        message.type !== "openTabsProgress" ||
        message.windowId !== windowId
      ) {
        return;
      }
      setRestoreState((current) =>
        current.step === "restoring"
          ? {
              ...current,
              processedCount: message.processedCount,
              totalCount: message.totalCount,
            }
          : current,
      );
    };
    chrome.runtime.onMessage.addListener(listener);

    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [isRestoring, windowId]);

  const selectedBackup = backups?.find(
    (backup) => backup.timestamp === selectedTimestamp,
  );
  const matchedWindowId =
    selectedBackup === undefined || actualTabs === undefined
      ? undefined
      : findBackupWindowId(selectedBackup.windows, treeId, actualTabs);
  const backupWindowId =
    chosenWindow !== undefined && chosenWindow.timestamp === selectedTimestamp
      ? chosenWindow.backupWindowId
      : matchedWindowId;
  const previewTree =
    backupWindowId === undefined
      ? undefined
      : selectedBackup?.windows[backupWindowId]?.tree;
  const backupWindows =
    selectedBackup === undefined || actualTabs === undefined
      ? []
      : Object.entries(selectedBackup.windows).map(([id, { tree }]) => ({
          id: Number(id),
          tree,
        }));
  // With just the one that seems to be this window, there’s nothing to choose.
  const isWindowPickerShown =
    backupWindows.length > 1 ||
    (backupWindows.length === 1 && matchedWindowId === undefined);
  // The backup’s nodes whose tabs restoring is to open, as of when this
  // window’s tabs were queried. The background service worker works them
  // out anew once restoring, so the number actually opened may differ.
  const missingNodes =
    previewTree === undefined || actualTabs === undefined
      ? []
      : findMissingBackupNodes(previewTree, actualTabs);
  const missingNodeIds = new Set(missingNodes.map((node) => node.id));
  const unopenableCount = missingNodes.filter(
    (node) =>
      getUnopenableReason(getBackupNodeOpenPage(node).url) !== undefined,
  ).length;

  const handleListKeyDown = (
    event: React.KeyboardEvent<HTMLUListElement>,
  ): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    // The backup being restored stays selected until this subview closes.
    if (!isIdle || backups === undefined || backups.length === 0) {
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    event.preventDefault();

    const currentIndex = backups.findIndex(
      (backup) => backup.timestamp === selectedTimestamp,
    );
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      currentIndex === -1
        ? 0
        : Math.min(Math.max(currentIndex + delta, 0), backups.length - 1);
    const nextBackup = backups[nextIndex];
    if (nextBackup === undefined) {
      return;
    }

    setSelectedTimestamp(nextBackup.timestamp);
  };

  const handlePreviewKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key !== "Escape") {
      return;
    }

    event.preventDefault();
    onClose();
  };

  const handleRestore = async (): Promise<void> => {
    if (
      windowId === undefined ||
      selectedTimestamp === null ||
      backupWindowId === undefined
    ) {
      return;
    }

    const message: TaborMessage = {
      type: "restoreBackup",
      windowId,
      timestamp: selectedTimestamp,
      backupWindowId,
    };
    if (missingNodes.length === 0) {
      void chrome.runtime.sendMessage(message);
      onClose();
      return;
    }

    // Moved off the “Restore” button, which gets disabled and then replaced:
    // focus would otherwise fall back to the document, out of reach of
    // `handlePreviewKeyDown`, and Escape would no longer close this subview.
    previewElement.current?.focus();
    setRestoreState({
      step: "restoring",
      processedCount: 0,
      // Replaced with the background service worker’s own count, which may
      // differ (see `missingNodes`), once it reports any progress.
      totalCount: missingNodes.length,
    });
    let result: OpenTabsResult | undefined;
    try {
      result = await chrome.runtime.sendMessage<
        TaborMessage,
        OpenTabsResult | undefined
      >(message);
    } catch (error) {
      console.error("Tabor: failed to restore a backup", { error });
    }
    setRestoreState({ step: "done", result });
  };

  const footerText =
    restoreState.step === "restoring"
      ? `Restoring… ${restoreState.processedCount}/${restoreState.totalCount}`
      : restoreState.step === "idle" && missingNodes.length > 0
        ? `${formatTabCount(missingNodes.length)} to open`
        : undefined;

  return (
    <SubviewFrame
      title="Backup history"
      onClose={onClose}
      footer={
        <>
          {footerText !== undefined && (
            <span className="backup-history__tab-count">{footerText}</span>
          )}
          {restoreState.step === "done" ? (
            <button
              type="button"
              className="subview__primary-action"
              // Back to the tree, where the restored tabs now are.
              onClick={onClose}
              onKeyDown={handlePreviewKeyDown}
            >
              Done
            </button>
          ) : (
            <button
              type="button"
              className="subview__primary-action"
              disabled={!isIdle || previewTree === undefined}
              onClick={() => void handleRestore()}
            >
              Restore
            </button>
          )}
        </>
      }
    >
      <p className="backup-history__note">
        A backup of the open windows’ trees is taken every 5 minutes. This list
        updates automatically.
      </p>
      <ul
        className="subview__list"
        ref={listElement}
        tabIndex={-1}
        onKeyDown={handleListKeyDown}
      >
        {backups === undefined && (
          <li className="subview__empty">Loading...</li>
        )}
        {backups?.length === 0 && (
          <li className="subview__empty">No backups yet.</li>
        )}
        {backups?.map((backup, index) => (
          <li
            key={backup.timestamp}
            ref={(element) => {
              if (element) {
                itemElements.current.set(backup.timestamp, element);
              } else {
                itemElements.current.delete(backup.timestamp);
              }
            }}
          >
            <button
              type="button"
              className={
                "subview__item" +
                (backup.timestamp === selectedTimestamp
                  ? " subview__item--selected"
                  : "")
              }
              // The backup being restored stays selected until this subview
              // closes.
              disabled={!isIdle}
              onClick={() => setSelectedTimestamp(backup.timestamp)}
            >
              <span className="backup-history__item-index">{index + 1}</span>
              {formatTimestamp(backup.timestamp)}
            </button>
          </li>
        ))}
      </ul>
      {isWindowPickerShown && selectedTimestamp !== null && (
        <label className="backup-history__window-picker">
          Window
          <select
            className="backup-history__window-select"
            value={backupWindowId ?? ""}
            disabled={!isIdle}
            onChange={(event) =>
              setChosenWindow({
                timestamp: selectedTimestamp,
                backupWindowId: Number(event.target.value),
              })
            }
            onKeyDown={handlePreviewKeyDown}
          >
            {backupWindowId === undefined && (
              <option value="" disabled>
                Choose a window
              </option>
            )}
            {backupWindows.map(({ id, tree }) => (
              <option key={id} value={id}>
                {(id === matchedWindowId ? "This window, " : "") +
                  describeBackupWindow(tree)}
              </option>
            ))}
          </select>
        </label>
      )}
      {restoreState.step === "done" ? (
        <div className="backup-history__notice" role="status">
          {describeOpenTabsResult(
            restoreState.result,
            "Restoring failed. Some of the tabs may have been opened already.",
          ).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : (
        previewTree !== undefined &&
        missingNodes.length > 0 && (
          <div className="backup-history__notice">
            <p>
              Restoring opens {formatTabCount(missingNodes.length)} not open in
              this window, marked at their left edges.
            </p>
            {unopenableCount > 0 && (
              <p>{describeUnopenableTabsToOpen(unopenableCount)}</p>
            )}
          </div>
        )
      )}
      <div
        className="subview__preview"
        ref={previewElement}
        // Focusable even when it doesn’t overflow, so a click on it still
        // keeps focus inside the subview for Escape to reach.
        tabIndex={-1}
        onKeyDown={handlePreviewKeyDown}
      >
        {selectedTimestamp === null ? (
          <p className="subview__empty">Select a backup to preview it.</p>
        ) : actualTabs === undefined ? (
          <p className="subview__empty">Loading...</p>
        ) : previewTree === undefined ? (
          <p className="subview__empty">
            None of this backup’s windows seems to be this one. Choose one above
            to preview it.
          </p>
        ) : (
          <TreePreview tree={previewTree} highlightedIds={missingNodeIds} />
        )}
      </div>
    </SubviewFrame>
  );
}

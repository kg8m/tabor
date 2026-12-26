import { useEffect, useRef, useState } from "react";
import type {
  OpenTabsProgressMessage,
  OpenTabsResult,
  TaborMessage,
} from "../../shared/messages";
import {
  countNestedTabs,
  createTreeFile,
  getTreeFileName,
  parseTreeFile,
  toNestedTabs,
  type NestedTab,
  type TreeFileError,
} from "../../shared/tree/export-file";
import {
  countUnopenableNestedTabs,
  toImportPreviewTree,
} from "../../shared/tree/import";
import type { TreeState } from "../../shared/tree/types";
import { SubviewFrame } from "./SubviewFrame";
import { TreePreview } from "./TreePreview";

interface ExportImportSubviewProps {
  windowId: number | undefined;
  tree: TreeState;
  isLoading: boolean;
  onClose: () => void;
}

/**
 * A file read for importing, along with what’s shown about it.
 */
interface ImportFile {
  tabs: NestedTab[];
  previewTree: TreeState;
  tabCount: number;
  unopenableCount: number;
}

const FILE_ERROR_MESSAGES: Record<TreeFileError | "unreadable", string> = {
  unreadable: "Couldn’t read this file.",
  invalidJson: "This file isn’t valid JSON.",
  unknownFormat: "This file isn’t one exported from Tabor.",
  unsupportedVersion:
    "This file was exported in a format version this Tabor doesn’t support.",
  invalidTab:
    "Some of the tabs in this file are broken, so none of them can be imported.",
};

// Spelled out wherever tabs get opened on the unopenable page (see
// `unopenable-page.ts`), both before importing and after.
const UNOPENABLE_PAGE_NOTE =
  "Reloading or disabling Tabor closes those tabs, and their URLs are lost with them.";

function formatTabCount(count: number): string {
  return count === 1 ? "1 tab" : `${count} tabs`;
}

/**
 * Save `content` as a file named `fileName`, through a temporary link with
 * `download` rather than `chrome.downloads`, which would need a permission
 * of its own.
 */
function downloadFile(content: string, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([content], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Revoked only after the download has had a chance to start: revoking it
  // right away can cancel a download that hasn’t read the blob yet.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

declare global {
  /**
   * The part of the File System Access API `pickJsonFile` uses, which
   * TypeScript’s own DOM types leave out.
   */
  function showOpenFilePicker(options: {
    types: { description: string; accept: Record<string, string[]> }[];
  }): Promise<FileSystemFileHandle[]>;
}

/**
 * Let a JSON file be chosen, or `undefined` if none was. Asks through
 * `showOpenFilePicker()` rather than an `<input type="file">`: Vivaldi
 * doesn’t show the file dialog for an input in the side panel, whether
 * clicked or asked through `showPicker()`.
 */
async function pickJsonFile(): Promise<File | undefined> {
  let handles: FileSystemFileHandle[];
  try {
    handles = await showOpenFilePicker({
      types: [
        { description: "JSON", accept: { "application/json": [".json"] } },
      ],
    });
  } catch (error) {
    // Closing the dialog without choosing a file.
    if (error instanceof DOMException && error.name === "AbortError") {
      return undefined;
    }
    throw error;
  }

  const [handle] = handles;
  return handle === undefined ? undefined : handle.getFile();
}

/**
 * What to tell about how importing turned out (see `OpenTabsResult`).
 */
function describeImportResult(result: OpenTabsResult | undefined): string[] {
  if (result === undefined) {
    return ["Importing failed. Some of the tabs may have been opened already."];
  }

  const lines = [
    `Opened ${result.openedCount} of ${formatTabCount(result.totalCount)}.`,
  ];
  if (result.isAborted) {
    lines.push("Stopped partway, as the window was closed.");
  }
  if (result.unopenablePageCount > 0) {
    lines.push(
      `${formatTabCount(result.unopenablePageCount)} couldn’t be opened by Tabor, so they show their URLs instead. ${UNOPENABLE_PAGE_NOTE}`,
    );
  }
  return lines;
}

/**
 * Exports this window’s tree to a file, and imports one into this window,
 * to bring tabs and their tree over to another browser profile or computer
 * (see `export-file.ts`).
 *
 * Exporting reads the tree the side panel already holds rather than asking
 * the background service worker: it’s the same tree, kept up to date by
 * `useWindowTree`.
 *
 * Importing reads a file, previews its tabs, and then has the background
 * service worker open them (see `importTree` message), showing how far it
 * has got meanwhile. Closing this subview midway doesn’t stop it; the tabs
 * keep being added to the tree, only how it turned out goes unshown.
 */
export function ExportImportSubview({
  windowId,
  tree,
  isLoading,
  onClose,
}: ExportImportSubviewProps) {
  /**
   * Where importing a file stands:
   * - `preview`: a file has been read, and its tabs are shown before
   *   importing them
   * - `importing`: its tabs are being opened, `processedCount` of them so
   *   far
   * - `done`: they’ve been opened, as `result` tells, or `undefined` if
   *   importing failed altogether
   */
  type ImportState =
    | { step: "preview" }
    | { step: "importing"; processedCount: number }
    | { step: "done"; result: OpenTabsResult | undefined };

  const bodyElement = useRef<HTMLDivElement>(null);
  const [importFile, setImportFile] = useState<ImportFile | undefined>(
    undefined,
  );
  const [importState, setImportState] = useState<ImportState>({
    step: "preview",
  });
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const exportTabCount = isLoading ? 0 : countNestedTabs(toNestedTabs(tree));
  const isImporting = importState.step === "importing";

  useEffect(() => {
    // See `BackupHistorySubview` for why this isn’t JSX’s `autoFocus`.
    bodyElement.current?.focus();
  }, [importFile]);

  useEffect(() => {
    if (!isImporting) {
      return;
    }

    const listener = (message: OpenTabsProgressMessage): void => {
      if (
        message.type !== "openTabsProgress" ||
        message.windowId !== windowId
      ) {
        return;
      }
      setImportState((current) =>
        current.step === "importing"
          ? { ...current, processedCount: message.processedCount }
          : current,
      );
    };
    chrome.runtime.onMessage.addListener(listener);

    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [isImporting, windowId]);

  const handleBack = (): void => {
    setImportFile(undefined);
    setImportState({ step: "preview" });
  };

  // Escape goes back the same way as the “Back” button while a file’s tabs
  // are previewed, as nothing has happened to them yet. Otherwise it closes
  // this subview, the same as “Done” once they’ve been imported.
  const handleKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key !== "Escape") {
      return;
    }

    event.preventDefault();
    if (importFile !== undefined && importState.step === "preview") {
      handleBack();
    } else {
      onClose();
    }
  };

  const handleExport = (): void => {
    const exportedAt = new Date();
    const file = createTreeFile(tree, exportedAt);
    downloadFile(JSON.stringify(file, null, 2), getTreeFileName(exportedAt));
  };

  const handleChooseFile = async (): Promise<void> => {
    let text: string;
    try {
      const file = await pickJsonFile();
      if (file === undefined) {
        return;
      }
      text = await file.text();
    } catch (error) {
      console.error("Tabor: failed to read a file to import", { error });
      setFileError(FILE_ERROR_MESSAGES.unreadable);
      return;
    }

    const parsed = parseTreeFile(text);
    if (!parsed.ok) {
      setFileError(FILE_ERROR_MESSAGES[parsed.error]);
      return;
    }

    setFileError(undefined);
    setImportState({ step: "preview" });
    setImportFile({
      tabs: parsed.tabs,
      previewTree: toImportPreviewTree(parsed.tabs),
      tabCount: countNestedTabs(parsed.tabs),
      unopenableCount: countUnopenableNestedTabs(parsed.tabs),
    });
  };

  const handleImport = async (): Promise<void> => {
    if (windowId === undefined || importFile === undefined) {
      return;
    }

    // Moved off the “Import” button, which gets disabled and then replaced:
    // focus would otherwise fall back to the document, out of reach of
    // `handleKeyDown`, and Escape would no longer close this subview.
    bodyElement.current?.focus();
    setImportState({ step: "importing", processedCount: 0 });
    const message: TaborMessage = {
      type: "importTree",
      windowId,
      tabs: importFile.tabs,
    };
    let result: OpenTabsResult | undefined;
    try {
      result = await chrome.runtime.sendMessage<
        TaborMessage,
        OpenTabsResult | undefined
      >(message);
    } catch (error) {
      console.error("Tabor: failed to import a tree", { error });
    }
    setImportState({ step: "done", result });
  };

  if (importFile !== undefined) {
    return (
      <SubviewFrame
        title="Import"
        onClose={onClose}
        footer={
          <>
            <span className="export-import__tab-count">
              {importState.step === "importing"
                ? `Importing… ${importState.processedCount}/${importFile.tabCount}`
                : formatTabCount(importFile.tabCount)}
            </span>
            {importState.step === "done" ? (
              <button
                type="button"
                className="subview__primary-action"
                // Back to the tree, where the imported tabs now are.
                onClick={onClose}
                onKeyDown={handleKeyDown}
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="subview__secondary-action"
                  disabled={isImporting}
                  onClick={handleBack}
                  onKeyDown={handleKeyDown}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="subview__primary-action"
                  disabled={
                    isImporting ||
                    importFile.tabCount === 0 ||
                    windowId === undefined
                  }
                  onClick={() => void handleImport()}
                  onKeyDown={handleKeyDown}
                >
                  Import
                </button>
              </>
            )}
          </>
        }
      >
        {importState.step === "done" ? (
          <div className="export-import__notice" role="status">
            {describeImportResult(importState.result).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        ) : (
          importFile.unopenableCount > 0 && (
            <div className="export-import__notice">
              <p>
                {formatTabCount(importFile.unopenableCount)} can’t be opened by
                Tabor, so they’ll show their URLs instead.{" "}
                {UNOPENABLE_PAGE_NOTE}
              </p>
            </div>
          )
        )}
        <div
          className="subview__preview"
          ref={bodyElement}
          // Focusable even when it doesn’t overflow, so that Escape reaches
          // `handleKeyDown` after a click on it, the same as
          // `BackupHistorySubview`’s preview.
          tabIndex={-1}
          onKeyDown={handleKeyDown}
        >
          {importFile.tabCount === 0 ? (
            <p className="subview__empty">This file has no tabs to import.</p>
          ) : (
            <TreePreview tree={importFile.previewTree} />
          )}
        </div>
      </SubviewFrame>
    );
  }

  return (
    <SubviewFrame title="Export/Import" onClose={onClose}>
      <div
        className="export-import__body"
        ref={bodyElement}
        // Focusable so that Escape reaches `handleKeyDown` even after a
        // click on the text, the same as `BackupHistorySubview`’s preview.
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <section className="export-import__section">
          <h3 className="export-import__heading">Export</h3>
          <p className="export-import__note">
            Saves this window’s tabs and their tree to a JSON file: each tab’s
            URL, title, favicon and note. Pinned tabs are saved as regular tabs,
            ahead of the rest.
          </p>
          <div className="export-import__actions">
            <span className="export-import__tab-count">
              {isLoading ? "Loading..." : formatTabCount(exportTabCount)}
            </span>
            <button
              type="button"
              className="subview__primary-action"
              disabled={exportTabCount === 0}
              onClick={handleExport}
            >
              Export
            </button>
          </div>
        </section>
        <section className="export-import__section">
          <h3 className="export-import__heading">Import</h3>
          <p className="export-import__note">
            Opens the tabs in a file exported from Tabor, along with their tree,
            after this window’s tabs. Each tab is suspended as soon as it’s
            opened, so that its page doesn’t load until it’s activated.
          </p>
          {fileError !== undefined && (
            <p className="export-import__error" role="alert">
              {fileError}
            </p>
          )}
          <div className="export-import__actions">
            <button
              type="button"
              className="subview__primary-action"
              onClick={() => void handleChooseFile()}
            >
              Choose file…
            </button>
          </div>
        </section>
      </div>
    </SubviewFrame>
  );
}

import { useEffect, useRef } from "react";
import {
  countNestedTabs,
  createTreeFile,
  getTreeFileName,
  toNestedTabs,
} from "../../shared/tree/export-file";
import type { TreeState } from "../../shared/tree/types";
import { SubviewFrame } from "./SubviewFrame";

interface ExportImportSubviewProps {
  tree: TreeState;
  isLoading: boolean;
  onClose: () => void;
}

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

/**
 * Exports this window’s tree to a file, to bring its tabs and their tree
 * over to another browser profile or computer (see `export-file.ts`).
 * Reads the tree the side panel already holds rather than asking the
 * background service worker: it’s the same tree, kept up to date by
 * `useWindowTree`.
 */
export function ExportImportSubview({
  tree,
  isLoading,
  onClose,
}: ExportImportSubviewProps) {
  const bodyElement = useRef<HTMLDivElement>(null);
  const tabCount = isLoading ? 0 : countNestedTabs(toNestedTabs(tree));

  useEffect(() => {
    // See `BackupHistorySubview` for why this isn’t JSX’s `autoFocus`.
    bodyElement.current?.focus();
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key !== "Escape") {
      return;
    }

    event.preventDefault();
    onClose();
  };

  const handleExport = (): void => {
    const exportedAt = new Date();
    const file = createTreeFile(tree, exportedAt);
    downloadFile(JSON.stringify(file, null, 2), getTreeFileName(exportedAt));
  };

  return (
    <SubviewFrame
      title="Export"
      onClose={onClose}
      footer={
        <>
          <span className="export-import__tab-count">
            {isLoading ? "Loading..." : formatTabCount(tabCount)}
          </span>
          <button
            type="button"
            className="subview__primary-action"
            disabled={tabCount === 0}
            onClick={handleExport}
            onKeyDown={handleKeyDown}
          >
            Export
          </button>
        </>
      }
    >
      <div
        className="export-import__body"
        ref={bodyElement}
        // Focusable so that Escape reaches `handleKeyDown` even after a
        // click on the text, the same as `BackupHistorySubview`’s preview.
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <p className="export-import__note">
          Saves this window’s tabs and their tree to a JSON file: each tab’s
          URL, title, favicon and note. Pinned tabs are saved as regular tabs,
          ahead of the rest.
        </p>
      </div>
    </SubviewFrame>
  );
}

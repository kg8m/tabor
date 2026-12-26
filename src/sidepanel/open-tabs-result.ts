import type { OpenTabsResult } from "../shared/messages";

// What the subviews opening tabs one by one tell about it (see
// `OpenTabsResult`): `ExportImportSubview` for importing a tree and
// `BackupHistorySubview` for restoring a backup.

// Spelled out wherever tabs get opened on the unopenable page (see
// `unopenable-page.ts`), both before opening them and after.
const UNOPENABLE_PAGE_NOTE =
  "Reloading or disabling Tabor closes those tabs, and their URLs are lost with them.";

/**
 * `count` tabs, spelled out as e.g. “1 tab” or “3 tabs”.
 */
export function formatTabCount(count: number): string {
  return count === 1 ? "1 tab" : `${count} tabs`;
}

/**
 * What to tell before opening tabs, `count` of which are known upfront to
 * be opened on the unopenable page.
 */
export function describeUnopenableTabsToOpen(count: number): string {
  return `${formatTabCount(count)} can’t be opened by Tabor, so they’ll show their URLs instead. ${UNOPENABLE_PAGE_NOTE}`;
}

/**
 * What to tell about how opening tabs turned out, or—if it failed
 * altogether, with `result` `undefined`—`failureMessage`.
 */
export function describeOpenTabsResult(
  result: OpenTabsResult | undefined,
  failureMessage: string,
): string[] {
  if (result === undefined) {
    return [failureMessage];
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

import {
  BACKUP_KEY_PREFIX,
  loadKeysBySuffix,
  loadValuesBySuffix,
  parseNonNegativeInteger,
} from "../storage-keys";
import { normalizeTree } from "./normalize";
import type { TreeState } from "./types";

/**
 * One window’s tree within a backup, along with its tree ID (see
 * `WINDOW_TREE_KEY_PREFIX`), which tells whose tree it is even after the
 * window’s tabs have changed beyond recognition or its window ID has changed
 * with a browser restart. `undefined` in a backup taken before tree IDs were
 * recorded in one.
 */
export interface BackupWindow {
  tree: TreeState;
  treeId: string | undefined;
}

/**
 * One point-in-time backup: every window’s tree as it stood at `timestamp`,
 * keyed by window ID.
 */
export interface BackupSnapshot {
  timestamp: number;
  windows: Record<number, BackupWindow>;
}

function getBackupStorageKey(timestamp: number): string {
  return `${BACKUP_KEY_PREFIX}${timestamp}`;
}

/**
 * Persist a full-state snapshot, keyed by `timestamp` (see
 * `selectBackupTimestampsToKeep` for how backups are later thinned out).
 */
export async function saveBackup(
  timestamp: number,
  windows: Record<number, BackupWindow>,
): Promise<void> {
  await chrome.storage.local.set({
    [getBackupStorageKey(timestamp)]: windows,
  });
}

// A window as it may be found in storage: a backup taken before tree IDs were
// recorded holds each window’s tree bare, without a `BackupWindow` around it.
type StoredBackupWindow = BackupWindow | TreeState;

function normalizeWindows(
  windows: Record<number, StoredBackupWindow>,
): Record<number, BackupWindow> {
  const normalized: Record<number, BackupWindow> = {};
  for (const [windowId, stored] of Object.entries(windows)) {
    normalized[Number(windowId)] =
      "tree" in stored
        ? { tree: normalizeTree(stored.tree), treeId: stored.treeId }
        : { tree: normalizeTree(stored), treeId: undefined };
  }
  return normalized;
}

/**
 * Load the snapshot saved at `timestamp`, or `undefined` if none exists
 * (e.g. it’s already been thinned out).
 */
export async function loadBackup(
  timestamp: number,
): Promise<Record<number, BackupWindow> | undefined> {
  const key = getBackupStorageKey(timestamp);
  const result = await chrome.storage.local.get(key);
  const windows = result[key] as Record<number, StoredBackupWindow> | undefined;
  return windows === undefined ? undefined : normalizeWindows(windows);
}

/**
 * Load every backup snapshot currently in storage, in no particular order.
 */
export async function loadAllBackups(): Promise<BackupSnapshot[]> {
  const stored = await loadValuesBySuffix(
    BACKUP_KEY_PREFIX,
    parseNonNegativeInteger,
  );
  const backups: BackupSnapshot[] = [];

  for (const [timestamp, value] of stored) {
    backups.push({
      timestamp,
      windows: normalizeWindows(value as Record<number, StoredBackupWindow>),
    });
  }

  return backups;
}

/**
 * The timestamp of every backup currently in storage, in no particular
 * order—without reading the snapshots themselves, for callers that only
 * need to decide which to keep (see `selectBackupTimestampsToKeep`).
 */
export async function loadBackupTimestamps(): Promise<number[]> {
  const keysByTimestamp = await loadKeysBySuffix(
    BACKUP_KEY_PREFIX,
    parseNonNegativeInteger,
  );
  return keysByTimestamp.keys().toArray();
}

/**
 * Delete the backups saved at the given timestamps.
 */
export async function removeBackups(timestamps: number[]): Promise<void> {
  await chrome.storage.local.remove(
    timestamps.map((timestamp) => getBackupStorageKey(timestamp)),
  );
}

// The first two edges are fixed (matching the backup interval); every edge
// after that is the sum of the previous two, so the gap between kept backups
// keeps widening the further back in time you go (5, 10, 15, 25, 40, 65,
// 105, ...). Expressed in minutes since that’s the unit backups are actually
// spaced in.
const FIRST_BUCKET_EDGE_MINUTES = 5;
const SECOND_BUCKET_EDGE_MINUTES = 10;

// Beyond this age, a bucket-thinned backup is dropped entirely instead of
// being kept forever—unless too few backups would then be left (see
// MIN_KEEP_COUNT below).
const MAX_AGE_MINUTES = 30 * 24 * 60;

// If there are more than this many backups to begin with,
// selectBackupTimestampsToKeep never lets the kept set drop below this many:
// when bucket-thinning plus the MAX_AGE_MINUTES cutoff would leave fewer, it
// tops up with the bucket survivors closest to the MAX_AGE_MINUTES
// cutoff—never with a bucket’s ordinary rejects, which stay thinned—e.g.
// after a long idle stretch, where every backup that survived thinning
// before going idle is now older than MAX_AGE_MINUTES.
//
// Kept well below how many bucket survivors regular backups leave within
// MAX_AGE_MINUTES (around 16), so under regular use this top-up never kicks
// in and no backup outlives MAX_AGE_MINUTES: a backup holds every tab’s URL
// and title as they stood back then, so it shouldn’t linger past that just
// to pad out the count. Only right after a long idle stretch does it keep a
// few older ones, and those go too once this many newer backups have piled
// up again.
const MIN_KEEP_COUNT = 5;

function generateBucketRangesMinutes(
  maxAgeMinutes: number,
): Array<[number, number]> {
  const ranges: Array<[number, number]> = [
    [FIRST_BUCKET_EDGE_MINUTES, SECOND_BUCKET_EDGE_MINUTES],
  ];

  let lower = FIRST_BUCKET_EDGE_MINUTES;
  let upper = SECOND_BUCKET_EDGE_MINUTES;
  while (upper <= maxAgeMinutes) {
    const next = lower + upper;
    ranges.push([upper, next]);
    lower = upper;
    upper = next;
  }

  return ranges;
}

/**
 * Decides which backup timestamps survive thinning, given the current time.
 *
 * If there are MIN_KEEP_COUNT or fewer backups to begin with, none of this
 * applies—there’s nothing worth thinning, so everything is kept.
 *
 * Otherwise: anything younger than the first bucket edge is always kept in
 * full (in normal operation there’s at most one such backup anyway, since
 * they’re taken on the same interval as the first edge). Everything older is
 * grouped into buckets whose age range doubles-ish in width the further
 * back they start (see `generateBucketRangesMinutes`), keeping only the
 * oldest backup in each bucket—the one that can stand in for the widest
 * span of time before the next kept backup.
 *
 * Bucket survivors older than MAX_AGE_MINUTES are then dropped. If that
 * leaves fewer than MIN_KEEP_COUNT backups, the shortfall is topped up with
 * the bucket survivors closest to the MAX_AGE_MINUTES cutoff—reaching past
 * MAX_AGE_MINUTES if it must, e.g. after a long idle stretch where every
 * survivor is now older than that cutoff. Under regular use there are
 * always more than MIN_KEEP_COUNT survivors within MAX_AGE_MINUTES, so this
 * never happens and nothing older than that cutoff is kept. This never
 * reaches into a bucket’s ordinary rejects (the ones dropped in favor of
 * their bucket’s survivor): otherwise a bucket still within MAX_AGE_MINUTES
 * would get padded back out with the closely-spaced backups it just
 * thinned.
 */
export function selectBackupTimestampsToKeep(
  timestamps: number[],
  now: number,
): number[] {
  if (timestamps.length <= MIN_KEEP_COUNT) {
    return timestamps;
  }

  const entries = timestamps.map((timestamp) => ({
    timestamp,
    ageMinutes: (now - timestamp) / 60_000,
  }));

  const bucketed = new Set<number>();

  for (const entry of entries) {
    if (entry.ageMinutes < FIRST_BUCKET_EDGE_MINUTES) {
      bucketed.add(entry.timestamp);
    }
  }

  const maxAge = Math.max(...entries.map((entry) => entry.ageMinutes));
  for (const [lower, upper] of generateBucketRangesMinutes(maxAge)) {
    let oldest: (typeof entries)[number] | undefined;

    for (const entry of entries) {
      if (
        entry.ageMinutes >= lower &&
        entry.ageMinutes < upper &&
        (oldest === undefined || entry.ageMinutes > oldest.ageMinutes)
      ) {
        oldest = entry;
      }
    }

    if (oldest !== undefined) {
      bucketed.add(oldest.timestamp);
    }
  }

  const kept = new Set(
    entries
      .filter((entry) => bucketed.has(entry.timestamp))
      .filter((entry) => entry.ageMinutes <= MAX_AGE_MINUTES)
      .map((entry) => entry.timestamp),
  );

  const shortfall = MIN_KEEP_COUNT - kept.size;
  if (shortfall > 0) {
    // Only bucket survivors that aged out past MAX_AGE_MINUTES are eligible
    // here—never a bucket’s ordinary rejects, or a bucket still within
    // MAX_AGE_MINUTES would get padded back out with the closely-spaced
    // backups it just thinned.
    const agedOutSurvivors = entries
      .filter(
        (entry) => bucketed.has(entry.timestamp) && !kept.has(entry.timestamp),
      )
      .toSorted((a, b) => a.ageMinutes - b.ageMinutes)
      .slice(0, shortfall);

    for (const entry of agedOutSurvivors) {
      kept.add(entry.timestamp);
    }
  }

  return [...kept];
}

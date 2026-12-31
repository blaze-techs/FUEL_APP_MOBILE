/** Export, restore and erase everything an account keeps in the cloud. */
import cloudStorageService from "./cloud-storage-service";
import { parseBackupKey } from "./stored-key";

export const BACKUP_VERSION = "fuelpro-cloud-backup-2.0";

export interface CloudBackup {
  version: string;
  exportedAt: string;
  keyCount: number;
  data: Record<string, unknown>;
}

export async function createCloudBackup(): Promise<CloudBackup> {
  const data = await cloudStorageService.getAll<unknown>();
  return {
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    keyCount: Object.keys(data).length,
    data,
  };
}

/** When the last full backup was downloaded, on any device. */
export const LAST_BACKUP_KEY = "last_backup";
export const BACKUP_DUE_DAYS = 30;

export interface LastBackup {
  at: string;
  records: number;
}

/** Whole days since the last backup, or null when there has never been one. */
export function daysSinceBackup(
  last: Partial<LastBackup> | null | undefined,
  now = Date.now(),
): number | null {
  const at = new Date(last?.at || "").getTime();
  return Number.isNaN(at) ? null : Math.max(0, Math.floor((now - at) / 864e5));
}

/** Save a full backup file. Returns the number of records; 0 saves nothing. */
export async function downloadCloudBackup(filename: string): Promise<number> {
  const backup = await createCloudBackup();
  if (backup.keyCount === 0) return 0;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  const last: LastBackup = { at: backup.exportedAt, records: backup.keyCount };
  // The file is already saved; failing to note the date must not hide that.
  await cloudStorageService.set(LAST_BACKUP_KEY, last).catch(() => {});
  return backup.keyCount;
}

/**
 * The cloud records in a backup file, or null when it is another kind of file.
 * Covers every format the app has written.
 */
export function readCloudBackup(file: unknown): Record<string, unknown> | null {
  if (!file || typeof file !== "object") return null;
  const f = file as Record<string, unknown>;
  const records =
    f.source === "cloud"
      ? f.cloudData
      : String(f.version || "").startsWith("fuelpro-cloud-backup") ||
          f.source === "FuelPro AI Assistant"
        ? f.data
        : null;
  return records && typeof records === "object" && !Array.isArray(records)
    ? (records as Record<string, unknown>)
    : null;
}

export interface RestoreResult {
  restored: number;
  failed: string[];
}

/** Write every record back. Reports what did not reach the cloud. */
export async function restoreCloudBackup(
  records: Record<string, unknown>,
): Promise<RestoreResult> {
  let restored = 0;
  const failed: string[] = [];
  for (const [name, value] of Object.entries(records)) {
    if (value === undefined || value === null) continue;
    const { key, stationId } = parseBackupKey(name);
    try {
      // Reading first gives the write the current version, so the backup
      // replaces what is there instead of being merged with it.
      await cloudStorageService.get(key, stationId);
      await cloudStorageService.set(key, value, stationId, {
        throwOnFailure: true,
      });
      restored += 1;
    } catch {
      failed.push(key);
    }
  }
  return { restored, failed };
}

/** Delete every cloud record of this account. Returns how many were removed. */
export async function eraseCloudData(): Promise<number> {
  const names = Object.keys(await cloudStorageService.getAll());
  for (const name of names) {
    const { key, stationId } = parseBackupKey(name);
    await cloudStorageService.delete(key, stationId);
  }
  return names.length;
}

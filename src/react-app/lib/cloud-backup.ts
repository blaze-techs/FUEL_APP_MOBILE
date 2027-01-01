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

const SECRET =
  /(secret|password|passkey|passwd|consumer_?key|api_?key|private_?key|access_?token|auth_?token|refresh_?token)$/i;

/** A copy without passwords and keys: a backup file gets sent and lost. */
export function withoutSecrets(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutSecrets);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k, x]) => !(typeof x === "string" && x && SECRET.test(k)))
      .map(([k, x]) => [k, withoutSecrets(x)]),
  );
}

/** Puts the secrets that are saved now back into a value from a file. */
export function keepSecrets(now: unknown, file: unknown): unknown {
  if (Array.isArray(file)) {
    const list = Array.isArray(now) ? now : [];
    return file.map((x, i) => {
      const id = (x as { id?: unknown } | null)?.id;
      return keepSecrets(
        id === undefined
          ? list[i]
          : list.find((n) => (n as { id?: unknown } | null)?.id === id),
        x,
      );
    });
  }
  if (!file || typeof file !== "object") return file;
  const old =
    now && typeof now === "object" && !Array.isArray(now)
      ? (now as Record<string, unknown>)
      : {};
  const out = Object.fromEntries(
    Object.entries(file).map(([k, x]) => [k, keepSecrets(old[k], x)]),
  );
  for (const [k, x] of Object.entries(old))
    if (!(k in out) && typeof x === "string" && x && SECRET.test(k)) out[k] = x;
  return out;
}

/** Records that say who may come in. They are not put in or taken from files. */
const NEVER = (key: string) => key === "data_lock";

/** Everything in the cloud, or what belongs to one station. */
export async function createCloudBackup(
  stationId?: string,
): Promise<CloudBackup> {
  const all = await cloudStorageService.getAll<unknown>(undefined, {
    throwOnFailure: true,
  });
  const data = Object.fromEntries(
    Object.entries(all)
      .filter(([name]) => {
        const p = parseBackupKey(name);
        return !NEVER(p.key) && (!stationId || p.stationId === stationId);
      })
      .map(([name, v]) => [name, withoutSecrets(v)]),
  );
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
export async function downloadCloudBackup(
  filename: string,
  stationId?: string,
): Promise<number> {
  const backup = await createCloudBackup(stationId);
  if (backup.keyCount === 0) return 0;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  // A copy of one station is not a backup of the business.
  if (stationId) return backup.keyCount;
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
    if (NEVER(key)) continue;
    try {
      // Reading first gives the write the current version, so the backup
      // replaces what is there instead of being merged with it.
      const now = await cloudStorageService.get(key, stationId);
      await cloudStorageService.set(key, keepSecrets(now, value), stationId, {
        throwOnFailure: true,
      });
      restored += 1;
    } catch {
      failed.push(key);
    }
  }
  return { restored, failed };
}

export interface Difference {
  name: string;
  key: string;
  stationId?: string;
  state: "same" | "different" | "missing";
  inFile: number;
  now: number;
}

/** How many entries a record holds, for people to compare. */
export const entries = (v: unknown): number =>
  Array.isArray(v)
    ? v.length
    : v && typeof v === "object"
      ? Object.keys(v).length
      : v === null || v === undefined
        ? 0
        : 1;

/** What restoring the file would change. */
export async function compareBackup(
  records: Record<string, unknown>,
): Promise<Difference[]> {
  const all = await cloudStorageService.getAll<unknown>(undefined, {
    throwOnFailure: true,
  });
  const now = new Map(
    Object.entries(all).map(([name, v]) => {
      const p = parseBackupKey(name);
      return [`${p.key}|${p.stationId || ""}`, v];
    }),
  );
  return Object.entries(records)
    .filter(([name, v]) => v != null && !NEVER(parseBackupKey(name).key))
    .map(([name, v]) => {
      const p = parseBackupKey(name);
      const here = now.get(`${p.key}|${p.stationId || ""}`);
      return {
        name,
        ...p,
        state:
          here === undefined
            ? "missing"
            : JSON.stringify(withoutSecrets(here)) ===
                JSON.stringify(withoutSecrets(v))
              ? "same"
              : "different",
        inFile: entries(v),
        now: entries(here),
      } as Difference;
    });
}

/** Deletes every cloud record, or those of one station. Returns how many. */
export async function eraseCloudData(stationId?: string): Promise<number> {
  const names = Object.keys(
    await cloudStorageService.getAll(undefined, { throwOnFailure: true }),
  )
    .map(parseBackupKey)
    .filter((p) => !stationId || p.stationId === stationId);
  for (const p of names) await cloudStorageService.delete(p.key, p.stationId);
  if (cloudStorageService.hasOfflineWritesPending())
    throw new Error(
      "Some records could not be deleted yet. Check your connection and try again.",
    );
  return names.length;
}

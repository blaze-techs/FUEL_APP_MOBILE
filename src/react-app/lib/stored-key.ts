/**
 * `app_kv` row ids are `<key>__<owner>` or `<key>__<owner>__<station>`.
 *
 * Code that listed rows only ever stripped a trailing owner, so every station
 * row kept the owner inside its name. Restores then wrote to rows nobody reads,
 * "clear all" deleted nothing, and issued customer links could not be found.
 */
export interface StoredKey {
  key: string;
  stationId?: string;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OWNER_AND_STATION = new RegExp(`^(.+)__${UUID}__(.+)$`, "i");
const TRAILING_UUID = new RegExp(`^(.+)__(${UUID})$`, "i");

/** Split a row id belonging to `ownerId`. */
export function parseRowId(id: string, ownerId: string): StoredKey {
  const owned = `__${ownerId}`;
  if (id.endsWith(owned)) return { key: id.slice(0, -owned.length) };
  const at = id.lastIndexOf(`${owned}__`);
  if (at > 0)
    return {
      key: id.slice(0, at),
      stationId: id.slice(at + owned.length + 2),
    };
  return { key: id };
}

/** The name used in backups and listings: `<key>` or `<key>__<station>`. */
export function joinStoredKey({ key, stationId }: StoredKey): string {
  return stationId ? `${key}__${stationId}` : key;
}

/**
 * Split a name from a backup file. Backups made before this fix hold
 * `<key>__<owner>__<station>`; they must still restore.
 */
export function parseBackupKey(name: string): StoredKey {
  const old = OWNER_AND_STATION.exec(name);
  if (old) return { key: old[1], stationId: old[2] };
  const current = TRAILING_UUID.exec(name);
  if (current) return { key: current[1], stationId: current[2] };
  return { key: name };
}

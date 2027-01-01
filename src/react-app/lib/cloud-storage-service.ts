/**
 * Cloud Storage Service — Supabase-backed, cross-device key/value store.
 *
 * Replaces localStorage as the source of truth for business data. Uses the
 * live `app_kv` table (JSONB `data`, `owner_id`, `station_id`, RLS-protected,
 * unlimited size, accessible from any device/browser signed into the same
 * Supabase account). localStorage is kept ONLY as a read-through cache for
 * offline performance — it is never the authoritative store.
 *
 * API is async and intentionally matches the shape callers already use
 * (get / set / delete / getAll), so contexts can adopt it with minimal churn.
 */

import {
  describeChange,
  isLogged,
  logKey,
  withActivities,
  type Activity,
} from "@/react-app/lib/activity-log";
import { getSupabaseClient } from "@/supabase/client";
import {
  compressJson,
  decompressAny,
  isCompressedPayload,
} from "@/react-app/lib/compression";
import {
  readCheckpointWithinWindow,
  clearSessionCheckpoint,
  checkpointEntry,
} from "@/react-app/lib/connectivity";
import { clearScopedLocalForOwner } from "@/react-app/lib/scoped-local-storage";
import { withRetry } from "@/react-app/lib/retry";
import {
  mergeEdits,
  rulesFor,
  sameValue,
} from "@/react-app/lib/three-way-merge";
import { joinStoredKey, parseRowId } from "./stored-key";

const COLLECTION = "fuel_data";

/** Who is at this device, for the activity log. */
function actorName(): string {
  try {
    const me = JSON.parse(
      localStorage.getItem("fuelpro_auth_identity") || "null",
    );
    return me?.name || me?.email || me?.phone || "Unknown";
  } catch {
    return "Unknown";
  }
}
/** Rows per request in getAll(); must not exceed the API's own limit. */
const GET_ALL_PAGE = 500;
const CACHE_PREFIX = "fuelpro_cloud_";

type Json =
  Record<string, unknown> | unknown[] | string | number | boolean | null;

export function cacheKey(
  key: string,
  ownerId?: string | null,
  stationId?: string,
): string {
  const owner = ownerId || currentUserIdSync() || "anonymous";
  const station = stationId || "global";
  return CACHE_PREFIX + owner + "__" + station + "__" + key;
}

/**
 * Canonical key for the in-memory cache map. Kept as an exported alias of
 * `cacheKey` because the write path and the read path MUST agree on one shape
 * (a mismatch silently wrote values nothing could read back).
 */
export function memoryKey(
  key: string,
  ownerId: string,
  stationId?: string,
): string {
  return cacheKey(key, ownerId, stationId);
}

function scopedCacheKey(
  key: string,
  ownerId: string,
  stationId?: string,
): string {
  return cacheKey(key, ownerId, stationId);
}

// Map: effective cache key -> { version, updatedAt } for the last value we
// READ, so the next set() can do an optimistic-concurrency check.
const knownVersions = new Map<
  string,
  { version: number; updatedAt?: string }
>();

function versionKey(key: string, stationId?: string): string {
  return stationId ? `${key}__${stationId}` : key;
}

/**
 * The saved value each record was last in step with, as JSON because screens
 * may change the object they were given. It is what both sides of a clash
 * started from, so edits made here and elsewhere can be joined.
 */
const baseValues = new Map<string, string>();

function inStep(
  key: string,
  stationId: string | undefined,
  value: unknown,
  version: number,
  updatedAt?: string,
): void {
  const vk = versionKey(key, stationId);
  knownVersions.set(vk, { version, updatedAt });
  baseValues.set(vk, JSON.stringify(value));
}

/** Our edit joined with what another device or screen saved meanwhile. */
function joinEdits<T>(key: string, base: string | null, remote: T, local: T) {
  return base == null
    ? mergeValues(remote, local)
    : mergeEdits(JSON.parse(base), remote, local, rulesFor(key));
}

/**
 * Build the app_kv row id for a logical key, scoped by user (and optionally
 * by station).
 *
 * CRITICAL: the row id MUST be unique per user (+ station). Earlier versions
 * used the bare key (e.g. "expenses_data") as the id with `onConflict: "id"`,
 * which meant every user sharing that key name overwrote the same row —
 * destroying other users' data and flipping `owner_id` so RLS
 * (`owner_id = auth.uid()`) locked the original owner out of their own data.
 *
 * Scoping by owner_id gives each user an isolated row for the same logical
 * key. Scoping additionally by station_id gives each station its own isolated
 * data set (so a user with multiple stations has independent expenses, prices,
 * suppliers, etc. per station), which is required unless a "Combined View" is
 * explicitly selected.
 *
 * Row id shapes:
 *   - station-scoped: `${key}__${ownerId}__${stationId}`
 *   - user-scoped:    `${key}__${ownerId}`   (legacy / combined-view)
 */
export function rowId(
  key: string,
  ownerId: string,
  stationId?: string,
): string {
  return stationId ? `${key}__${ownerId}__${stationId}` : `${key}__${ownerId}`;
}

/** The legacy user-scoped id (used for backward-compatible reads). */
function userScopedId(key: string, ownerId: string): string {
  return `${key}__${ownerId}`;
}

/**
 * Coerce a value read from the app_kv `data` (JSONB) column into the expected
 * JSON shape. Older versions of set() (and some manual API inserts) stored
 * arrays/objects as a double-encoded JSON STRING inside the JSONB column
 * (e.g. the column held `"[{ ... }]"` instead of `[{ ... }]`). Without this
 * guard, callers that check `Array.isArray(value)` would see `false` for the
 * string and silently discard ALL cloud-synced per-component data (suppliers,
 * expenses, shifts, payroll, etc.) — manifesting as an empty UI even though
 * the data exists in the DB. This helper transparently unwraps such strings
 * so existing rows auto-heal: the next set() repersists the parsed value as
 * proper JSONB, fixing the stored data without any migration script.
 */
function coerceJson<T = Json>(raw: unknown): T | null {
  if (raw == null) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      // Not JSON — return the original string wrapped as the value.
      return raw as unknown as T;
    }
  }
  return raw as T;
}

/**
 * Read-side adapter: run coerceJson for legacy/double-encoded strings, then
 * transparently decompress any gzip-compressed payload written by set().
 * Returns null only when there is genuinely no value. Existing uncompressed
 * rows pass through unchanged.
 */
function decodeRow<T = Json>(raw: unknown): T | null {
  const coerced = coerceJson<T>(raw);
  if (coerced == null) return null;
  // Handles both the current `{__compressed,c,o}` envelope and the legacy
  // `{__c:1,d,n,z}` envelope (including nested/double-wrapped rows).
  return decompressAny<T>(coerced);
}

/**
 * How a value is saved. Price schedules are always compressed: an old database
 * job only reads them uncompressed, and it marks a change as applied without
 * changing the price in the fuel list. The app applies them itself
 * (components/PriceAutomation.tsx).
 */
function storedForm(key: string, value: unknown): unknown {
  return compressJson(value, key === "price_schedules");
}

/**
 * Merge two values when it is not known what both started from. The "local" value is
 * the user's latest edit; "remote" is the newer revision from another device.
 * Strategy:
 *  - Objects: deep-merge, with LOCAL fields winning on conflict (the user's
 *    most recent edit takes precedence), but remote keys the local edit
 *    didn't touch are preserved (so a concurrent edit on another device isn't
 *    lost).
 *  - Arrays of records (objects with an `id` / `key` / `empId` field): union
 *    by id, keeping the element from whichever side has it, and for shared
 *    ids keeping the LOCAL (newer edit) element.
 *  - Arrays of primitives: local wins (the user explicitly set a new list).
 *  - Primitives: local wins (it's the user's latest edit).
 *  - null/undefined remote: local wins; null/undefined local: remote wins.
 */
export function mergeValues<T>(remote: T | null, local: T): T {
  if (remote == null) return local;
  if (local == null) return remote;

  // Never merge compression envelopes as if they were data — decode both
  // sides to plain values first, otherwise the object-merge branch would
  // produce a corrupt hybrid ({staff:[], ..., __compressed:true, c:...}).
  if (
    isCompressedPayload(remote) ||
    isCompressedPayload(local) ||
    (typeof remote === "object" &&
      remote !== null &&
      (remote as Record<string, unknown>).__c === 1) ||
    (typeof local === "object" &&
      local !== null &&
      (local as Record<string, unknown>).__c === 1)
  ) {
    const r = decompressAny(remote);
    const l = decompressAny(local);
    if (r == null) return (l ?? local) as T;
    if (l == null) return r as T;
    return mergeValues(r as T, l as T);
  }

  if (Array.isArray(remote) && Array.isArray(local)) {
    // Array-of-records union by id.
    const allItems = [...remote, ...local];
    const isRecord = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    if (allItems.every(isRecord)) {
      const idKey = allItems
        .map((r) =>
          Object.keys(r).find((k) => /^(id|key|empId|uid|uid)$/i.test(k)),
        )
        .find(Boolean);
      if (idKey) {
        const byId = new Map<string, Record<string, unknown>>();
        for (const r of remote as Record<string, unknown>[]) {
          const id = String(r[idKey] ?? "");
          if (id) byId.set(id, r);
        }
        // Local entries override remote (newer edit) for the same id.
        for (const r of local as Record<string, unknown>[]) {
          const id = String(r[idKey] ?? "");
          if (id) byId.set(id, r);
          else byId.set(`__noid_${Date.now()}_${Math.random()}`, r);
        }
        return Array.from(byId.values()) as T;
      }
    }
    // Arrays of primitives or unidentifiable records: local wins.
    return local;
  }

  if (
    typeof remote === "object" &&
    typeof local === "object" &&
    !Array.isArray(remote) &&
    !Array.isArray(local)
  ) {
    const merged: Record<string, unknown> = {
      ...(remote as Record<string, unknown>),
    };
    for (const [k, v] of Object.entries(local as Record<string, unknown>)) {
      // Local value wins, but if both are objects, deep-merge to preserve
      // concurrent remote sub-edits.
      const rv = merged[k];
      if (
        typeof v === "object" &&
        v !== null &&
        !Array.isArray(v) &&
        typeof rv === "object" &&
        rv !== null &&
        !Array.isArray(rv)
      ) {
        merged[k] = mergeValues(
          rv as Record<string, unknown>,
          v as Record<string, unknown>,
        );
      } else {
        merged[k] = v;
      }
    }
    return merged as T;
  }

  // Primitives: local (user's latest edit) wins.
  return local;
}

/**
 * Current authenticated user id, or null.
 *
 * SYNCHRONOUS FAST-PATH: reads from localStorage (`fuelpro_auth_identity`,
 * written by AuthContext on login) BEFORE making any network call. This
 * eliminates the 200-500ms `auth.getUser()` round-trip that previously
 * blocked EVERY `get()`/`set()` call — the single biggest source of latency
 * in the entire data-loading pipeline. Falls back to the Supabase client
 * only when localStorage doesn't have it (first render before AuthContext
 * persists).
 */
let cachedUserId: string | null = null;
let userIdCacheTs = 0;
const USER_ID_CACHE_TTL = 30_000; // 30 seconds

function readUserIdFromStorage(): string | null {
  try {
    const raw = localStorage.getItem("fuelpro_auth_identity");
    if (raw) {
      const identity = JSON.parse(raw);
      if (identity?.id) return identity.id;
    }
  } catch {
    // ignore
  }
  return null;
}

async function currentUserId(): Promise<string | null> {
  // 1. In-memory cache (fastest).
  if (cachedUserId && Date.now() - userIdCacheTs < USER_ID_CACHE_TTL) {
    return cachedUserId;
  }
  // 2. localStorage (synchronous, no network).
  const stored = readUserIdFromStorage();
  if (stored) {
    cachedUserId = stored;
    userIdCacheTs = Date.now();
    return stored;
  }
  // 3. Supabase client (network call, slowest).
  try {
    const client = getSupabaseClient();
    const { data } = await client.auth.getUser();
    const id = data.user?.id ?? null;
    if (id) {
      cachedUserId = id;
      userIdCacheTs = Date.now();
    }
    return id;
  } catch {
    return null;
  }
}

/**
 * SYNCHRONOUS user id — for instant renders. Reads from the in-memory cache
 * or localStorage. Returns null if no user is known yet (first paint before
 * AuthContext persists). Callers that need a definitive answer should still
 * use the async `currentUserId()`.
 */
function currentUserIdSync(): string | null {
  if (cachedUserId && Date.now() - userIdCacheTs < USER_ID_CACHE_TTL) {
    return cachedUserId;
  }
  return readUserIdFromStorage();
}

/** Read-through cache helper. */
function readCache<T>(
  key: string,
  ownerId?: string | null,
  stationId?: string,
): T | null {
  try {
    const raw =
      localStorage.getItem(cacheKey(key, ownerId, stationId)) ??
      // Saved under this name by earlier versions, and then never found.
      (stationId
        ? localStorage.getItem(
            cacheKey(`${key}__${stationId}`, ownerId, stationId),
          )
        : null);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeCache<T>(
  key: string,
  value: T,
  ownerId?: string | null,
  stationId?: string,
): void {
  try {
    if (stationId)
      localStorage.removeItem(
        cacheKey(`${key}__${stationId}`, ownerId, stationId),
      );
    localStorage.setItem(
      cacheKey(key, ownerId, stationId),
      JSON.stringify(value),
    );
  } catch {}
}

function clearCache(
  key: string,
  ownerId?: string | null,
  stationId?: string,
): void {
  try {
    localStorage.removeItem(cacheKey(key, ownerId, stationId));
  } catch {}
}

// ---------------------------------------------------------------------------
// OFFLINE WRITE QUEUE
// ---------------------------------------------------------------------------
// When `set()`/`delete()` fail because the network is unavailable (or the
// Supabase session expired), the operation is appended to a durable queue in
// localStorage. A single global listener (window online event + visibility
// change + periodic retry) flushes the queue once connectivity is restored so
// offline edits are never lost — they reach the cloud automatically as soon as
// the device is back online.
//
// The queue stores the LAST write per logical key (coalescing rapid edits so a
// user typing into a price field offline doesn't queue 50 writes — only the
// final value matters). Deletions are stored as `{ op: "delete" }`.

const OFFLINE_QUEUE_KEY = "fuelpro_offline_queue_v1";

type QueuedOp =
  | {
      op: "set";
      key: string;
      value: Json;
      /** What the first waiting edit started from, as JSON. */
      base?: string;
      ownerId: string;
      stationId?: string;
      ts: number;
    }
  | {
      op: "delete";
      key: string;
      ownerId: string;
      stationId?: string;
      ts: number;
    };

function readQueue(): QueuedOp[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedOp[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(q: QueuedOp[]): void {
  try {
    // Cap the queue size to avoid unbounded growth (keep the most recent 200
    // ops — coalescing means this is per-key, not per-keystroke).
    const capped = q.slice(-200);
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(capped));
  } catch {
    /* ignore quota */
  }
}

/** Coalesce: replace any existing op for the same key+station, then append. */
function enqueueSet(
  key: string,
  value: Json,
  ownerId: string,
  stationId?: string,
): void {
  const isThis = (op: QueuedOp) =>
    op.key === key && op.ownerId === ownerId && op.stationId === stationId;
  const queue = readQueue();
  const waiting = queue.find(isThis);
  const base =
    (waiting?.op === "set" ? waiting.base : undefined) ??
    baseValues.get(versionKey(key, stationId));
  const q = queue.filter((op) => !isThis(op));
  q.push({ op: "set", key, value, base, ownerId, stationId, ts: Date.now() });
  writeQueue(q);
}

function enqueueDelete(key: string, ownerId: string, stationId?: string): void {
  const q = readQueue().filter(
    (op) =>
      !(op.key === key && op.ownerId === ownerId && op.stationId === stationId),
  );
  q.push({ op: "delete", key, ownerId, stationId, ts: Date.now() });
  writeQueue(q);
}

function removeQueuedOp(op: QueuedOp): void {
  const q = readQueue().filter(
    (o) =>
      !(o.key === op.key && o.stationId === op.stationId && o.ts === op.ts),
  );
  writeQueue(q);
}

/** Whether there are pending offline writes awaiting sync. */
function isTransientCloudError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? "");
  const e = error as Record<string, unknown>;
  const status =
    typeof e?.status === "number"
      ? e.status
      : typeof e?.statusCode === "number"
        ? e.statusCode
        : null;
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    (status != null && status >= 500) ||
    /network|fetch|timeout|temporar|connection|socket|rate limit|gateway|service unavailable/i.test(
      text,
    )
  );
}

function hasPendingOfflineOps(): boolean {
  return readQueue().length > 0;
}

const READ_ATTEMPT_TIMEOUT_MS = 10_000;

/** Reject if `p` has not settled within `ms` (the underlying request is left to finish). */
export function withAttemptTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`network timeout after ${ms}ms`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

class CloudStorageService {
  private memoryCache = new Map<string, { value: unknown; ts: number }>();
  /** In-flight reads, deduplicated so concurrent gets share one round-trip. */
  private inflight = new Map<string, Promise<unknown>>();
  private memTtlMs = 60_000; // 60 seconds — data rarely changes faster than this

  /** Synchronous current-user id (in-memory cache / localStorage). */
  currentUserIdSync(): string | null {
    return currentUserIdSync();
  }

  /**
   * EGRESS-SAVING KILL SWITCH for Supabase Realtime subscriptions.
   *
   * Supabase Free plan counts Realtime messages toward a quota (2,000,000 /
   * month on the org). With 30+ components each opening a realtime channel on
   * app_kv, every cross-device write fans out to ~30 subscribed channels —
   * each message counts. Under sustained multi-device usage this hits the cap
   * (observed 96%+). When `realtimeEnabled` is `false`, `subscribe()` /
   * `subscribeToStation()` return a no-op unsubscribe and open NO channels,
   * so Realtime message count drops to ~0. Cross-device sync then relies on
   * the periodic read-through cache + manual refresh instead.
   *
   * Persisted in localStorage (`fuelpro_realtime_enabled`) so the user's
   * choice survives reloads. Toggled from the Data Manager "Storage & Egress"
   * panel. Default: ENABLED (instant cross-device sync is a core feature).
   */
  // Realtime is ON by default because cross-device business data must converge
  // quickly. The Data Manager can explicitly disable it by storing "0".
  // The shared owner-wide multiplexer keeps this to one channel per signed-in
  // account instead of one channel per component.
  private realtimeEnabled = (() => {
    try {
      return localStorage.getItem("fuelpro_realtime_enabled") !== "0";
    } catch {
      return true;
    }
  })();

  /** Toggle Realtime subscriptions on/off (egress-saver). */
  setRealtimeEnabled(enabled: boolean): void {
    this.realtimeEnabled = enabled;
    try {
      localStorage.setItem("fuelpro_realtime_enabled", enabled ? "1" : "0");
    } catch {
      /* ignore quota errors */
    }
  }

  isRealtimeEnabled(): boolean {
    return this.realtimeEnabled;
  }

  // -------------------------------------------------------------------------
  // SHARED-CHANNEL MULTIPLEXER (egress saver)
  // -------------------------------------------------------------------------
  // Supabase bills Realtime MESSAGES, and each open channel generates
  // presence + system messages on top of data messages. Before this
  // multiplexer, every `subscribe(key)` opened its OWN channel
  // (`app_kv:<scopedId>`), so 30 components = 30 channels = ~30x the
  // overhead. Now all per-key subscriptions for the SAME owner share ONE
  // channel (`app_kv:mux:<ownerId>`) that listens to every app_kv row for
  // that owner (filter `owner_id=eq.<ownerId>`). The single channel's
  // callback fans the payload out to the registered per-key callbacks by
  // matching the row id. Net effect: 30 channels -> 1 channel, a ~30x
  // reduction in non-data Realtime messages for a typical session.
  private muxChannel: ReturnType<
    ReturnType<typeof getSupabaseClient>["channel"]
  > | null = null;
  private muxCallbacks = new Map<
    string,
    Set<(value: unknown, rowId: string) => void>
  >();
  /** Wildcard callbacks that receive EVERY row change for the owner (used by
   *  subscribeToStation). Sharing the mux channel avoids a 2nd open channel. */
  private muxWildcardCallbacks = new Set<
    (value: unknown, rowId: string) => void
  >();
  private muxOwnerId: string | null = null;
  private muxStarting = false;

  /**
   * Get (or lazily start) the single shared owner channel and register a
   * callback for a specific scoped row id. Returns an unsubscribe fn.
   * Falls back to a dedicated channel if the shared channel can't start.
   */
  private async muxSubscribe<T>(
    scopedId: string,
    cacheK: string,
    callback: (value: T | null) => void,
  ): Promise<() => void> {
    const ownerId = await currentUserId();
    if (!ownerId) return () => {};

    // Register the callback keyed by the scoped row id.
    let set = this.muxCallbacks.get(scopedId);
    if (!set) {
      set = new Set();
      this.muxCallbacks.set(scopedId, set);
    }
    const wrapped = (value: unknown, _rowId: string) => callback(value as T);
    set.add(wrapped);

    // Lazily start the shared channel once per owner.
    if (!this.muxChannel) {
      await this.startMuxChannel(ownerId);
    }

    return () => {
      set?.delete(wrapped);
      if (set && set.size === 0) this.muxCallbacks.delete(scopedId);
      this.maybeTearDownMux();
    };
  }

  /** Register a wildcard callback that receives every owner row change. */
  private async muxSubscribeAll<T>(
    callback: (rowId: string, value: T | null) => void,
  ): Promise<() => void> {
    const ownerId = await currentUserId();
    if (!ownerId) return () => {};
    const wrapped = (value: unknown, rowId: string) =>
      callback(rowId, value as T);
    this.muxWildcardCallbacks.add(wrapped);
    if (!this.muxChannel) {
      await this.startMuxChannel(ownerId);
    }
    return () => {
      this.muxWildcardCallbacks.delete(wrapped);
      this.maybeTearDownMux();
    };
  }

  /** Version of each row as last handed to the open screens. */
  private seenVersions = new Map<string, number>();
  private catchingUp = false;

  /**
   * Re-read the rows that open screens are showing and pass on those that
   * changed. Live updates sent while the phone slept or had no network are
   * lost, so without this a screen kept old data until it was opened again.
   */
  async catchUp(): Promise<void> {
    // Edits made offline go first; the saved rows are older than they are.
    if (this.catchingUp || hasPendingOfflineOps()) return;
    const ids = [...this.muxCallbacks.keys()];
    const ownerId = currentUserIdSync();
    if (!ids.length || !ownerId) return;
    this.catchingUp = true;
    try {
      const client = getSupabaseClient();
      const { data: rows } = await client
        .from("app_kv")
        .select("id, version")
        .eq("owner_id", ownerId)
        .in("id", ids);
      const changed = (rows ?? [])
        .filter((row: { id: string; version: number | null }) => {
          const known = knownVersions.get(
            row.id.replace(`__${ownerId}`, ""),
          )?.version;
          const last = Math.max(known ?? 0, this.seenVersions.get(row.id) ?? 0);
          return last > 0 && (row.version ?? 1) > last;
        })
        .map((row: { id: string }) => row.id);
      if (!changed.length) return;
      const { data: full } = await client
        .from("app_kv")
        .select("id, data, version")
        .eq("owner_id", ownerId)
        .in("id", changed);
      if (hasPendingOfflineOps()) return;
      for (const row of (full ?? []) as Array<{
        id: string;
        data: unknown;
        version: number | null;
      }>) {
        this.seenVersions.set(row.id, row.version ?? 1);
        const value = decodeRow(row.data);
        if (value == null) continue;
        this.remember(row.id, value);
        this.fromElsewhere(row.id, row.version ?? 1, value);
      }
    } catch {
      /* still offline: the next return to the app tries again */
    } finally {
      this.catchingUp = false;
    }
  }

  /** Keep a value from another device for screens that open later. */
  private remember(id: string, value: unknown): void {
    const ownerId = currentUserIdSync() || "anonymous";
    const { key, stationId } = parseRowId(id, ownerId);
    if (this.writing.has(versionKey(key, stationId))) return;
    writeCache(key, value, ownerId, stationId);
    this.memoryCache.set(scopedCacheKey(key, ownerId, stationId), {
      value,
      ts: Date.now(),
    });
  }

  /** Tear down the shared channel when no callbacks remain. */
  private maybeTearDownMux(): void {
    if (
      this.muxCallbacks.size === 0 &&
      this.muxWildcardCallbacks.size === 0 &&
      this.muxChannel
    ) {
      try {
        getSupabaseClient().removeChannel(this.muxChannel);
      } catch {
        /* ignore */
      }
      this.muxChannel = null;
      this.muxOwnerId = null;
    }
  }

  /** Start the single shared owner-wide app_kv channel. */
  private async startMuxChannel(ownerId: string): Promise<void> {
    if (this.muxChannel || this.muxStarting) return;
    if (this.muxOwnerId && this.muxOwnerId !== ownerId) return; // owner changed
    this.muxStarting = true;
    try {
      const client = getSupabaseClient();
      this.muxOwnerId = ownerId;
      this.muxChannel = client
        .channel(`app_kv:mux:${ownerId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "app_kv",
            filter: `owner_id=eq.${ownerId}`,
          },
          (payload) => {
            const row =
              payload.eventType === "DELETE"
                ? (payload.old as { id?: string })
                : (payload.new as { id?: string; data?: unknown });
            const id = row?.id ?? "";
            if (!id) return;
            const { key, stationId } = parseRowId(id, ownerId);
            const known = knownVersions.get(versionKey(key, stationId));
            const version =
              (payload.new as { version?: number })?.version ??
              (known?.version ?? 0) + 1;
            if (typeof version === "number") this.seenVersions.set(id, version);
            const rawValue = (payload.new as { data?: unknown })?.data ?? null;
            const decoded = rawValue == null ? null : decodeRow(rawValue);
            if (decoded == null && payload.eventType !== "DELETE") {
              // Too big to be sent along: fetch it.
              this.seenVersions.delete(id);
              void this.catchUp();
              return;
            }
            if (decoded != null) {
              this.remember(id, decoded);
              this.fromElsewhere(id, version, decoded);
            } else {
              for (const cb of this.muxCallbacks.get(id) ?? []) cb(null, id);
            }
            // Fan out to wildcard (subscribeToStation) callbacks.
            if (this.muxWildcardCallbacks.size > 0) {
              for (const cb of this.muxWildcardCallbacks) cb(decoded, id);
            }
          },
        )
        .subscribe();
    } catch {
      this.muxChannel = null;
      this.muxOwnerId = null;
    } finally {
      this.muxStarting = false;
    }
  }

  /** Whether Supabase auth is available (client configured + user signed in). */
  async isAvailable(): Promise<boolean> {
    return (await currentUserId()) !== null;
  }

  /**
   * SYNCHRONOUS cached read — returns data from the in-memory cache or the
   * localStorage read-through cache with ZERO network calls. Use this in
   * useState initializers so the FIRST render shows data instantly (before
   * the async `get()` resolves). Returns null if no cache exists yet.
   *
   * The async `get()` should still be called on mount to sync from cloud,
   * but `getCached()` eliminates the blank-state flash on cross-device login
   * and on every tab switch/navigation.
   */
  getCached<T = Json>(key: string, stationId?: string): T | null {
    const ownerId = currentUserIdSync();
    const ck = scopedCacheKey(key, ownerId || "anonymous", stationId);
    // 1. In-memory cache (instant).
    const mem = this.memoryCache.get(ck);
    if (mem) {
      return mem.value as T;
    }
    // 2. localStorage read-through cache (instant, no network).
    return readCache<T>(key, ownerId || "anonymous", stationId);
  }

  /** Whether a value is cached (memory or localStorage) for instant access. */
  hasCached(key: string, stationId?: string): boolean {
    return this.getCached(key, stationId) != null;
  }

  /** Clear the in-memory + localStorage cache for a key (forces next get() to
   *  re-fetch from cloud). Used by the Cloud Diagnostics panel. */
  clearCache(key: string, stationId?: string): void {
    const ownerId = currentUserIdSync();
    const cacheOwner = ownerId || "anonymous";
    const ck = scopedCacheKey(key, cacheOwner, stationId);
    this.memoryCache.delete(ck);
    clearCache(key, cacheOwner, stationId);
  }

  /**
   * Get a value from cloud (app_kv). Falls back to the local cache when the
   * network or auth is unavailable so reads never block the UI.
   *
   * When `stationId` is provided, reads the station-scoped row first. If that
   * does not exist, falls back to the user-scoped row (legacy / pre-station
   * data) so existing data migrates transparently on first read. The next
   * `set()` repersists it under the station-scoped id.
   */
  /**
   * Deduplicated authoritative read. Multiple components mounting at once
   * often request the same app_kv row; share one in-flight Supabase request
   * instead of creating N identical network round-trips.
   */
  async get<T = Json>(key: string, stationId?: string): Promise<T | null> {
    const ownerId = currentUserIdSync() || "anonymous";
    const requestKey = `${ownerId}::${stationId ?? "global"}::${key}`;
    const existing = this.inflight.get(requestKey);
    if (existing) return existing as Promise<T | null>;

    // Bounded so a weak connection (common at forecourts) never leaves a
    // screen on "Loading…": each attempt gets a hard timeout, retries are
    // capped, and if the network still has not answered we serve the last
    // value this device saw (when it has one) instead of waiting forever.
    // Writes still go through optimistic-concurrency checks, so serving a
    // cached read cannot silently overwrite newer cloud data.
    const writing = this.writing.get(versionKey(key, stationId));
    const request = (
      writing
        ? Promise.race([writing, new Promise((r) => setTimeout(r, 4000))])
        : Promise.resolve()
    ).then(() => this.readSaved<T>(key, ownerId, stationId));
    this.inflight.set(requestKey, request);
    try {
      return await request;
    } finally {
      if (this.inflight.get(requestKey) === request) {
        this.inflight.delete(requestKey);
      }
    }
  }

  private async readSaved<T>(
    key: string,
    ownerId: string,
    stationId?: string,
  ): Promise<T | null> {
    const saved = await withRetry(
      () =>
        withAttemptTimeout(
          this.getAuthoritative<T>(key, stationId),
          READ_ATTEMPT_TIMEOUT_MS,
        ),
      {
        maxAttempts: 3,
        baseDelayMs: 300,
        maxDelayMs: 2000,
      },
    ).catch((err) => {
      const cached =
        readCheckpointWithinWindow<T>(key) ??
        readCache<T>(key, ownerId, stationId);
      if (cached != null) {
        console.warn(
          `[CloudStorage] get "${key}" timed out/failed; serving last known value from this device.`,
          err,
        );
        return cached;
      }
      throw err;
    });
    // Edits made offline are not in the saved record yet.
    const waiting = readQueue().find(
      (op) =>
        op.key === key && op.stationId === stationId && op.ownerId === ownerId,
    );
    if (!waiting) return saved;
    if (waiting.op === "delete") return null;
    const mine = waiting.value as T;
    return saved == null
      ? mine
      : (joinEdits(key, waiting.base ?? null, saved, mine) as T);
  }

  private async getAuthoritative<T = Json>(
    key: string,
    stationId?: string,
  ): Promise<T | null> {
    const ownerId = await currentUserId();
    const cacheOwner = ownerId || "anonymous";
    const ck = scopedCacheKey(key, cacheOwner, stationId);
    // Online reads are authoritative: only fall back to cache when genuinely offline.
    const browserOnline =
      typeof navigator === "undefined" ? true : navigator.onLine !== false;
    // Online reads MUST query Supabase for the authoritative revision.
    if (!ownerId) return readCache<T>(key, "anonymous", stationId);

    try {
      const client = getSupabaseClient();
      const scopedId = rowId(key, ownerId, stationId);

      // 1. Station-scoped row (when stationId provided).
      if (stationId) {
        const { data, error } = await client
          .from("app_kv")
          .select("data, version, updated_at")
          .eq("id", scopedId)
          .eq("owner_id", ownerId)
          .maybeSingle();
        if (error) throw error;
        if (data?.data != null) {
          const value = decodeRow<T>(data.data);
          if (value != null) {
            // Record the version we just read so the next set() can do an
            // optimistic-concurrency check (prevents multi-device overwrites).
            inStep(
              key,
              stationId,
              value,
              (data.version as number) ?? 1,
              data.updated_at as string | undefined,
            );
            this.memoryCache.set(ck, { value, ts: Date.now() });
            writeCache(key, value, ownerId, stationId);
            // Auto-heal: if the stored row was a double-encoded string,
            // repersist as proper JSONB so future reads skip the parse.
            if (typeof data.data === "string") {
              this.set(key, value, stationId).catch(() => {});
            }
            return value;
          }
        }
      }

      // Do NOT fall back from a station-scoped key to the user-scoped key.
      // Doing that makes a newly selected station inherit another station's
      // cached/company/sales values, which presents as “imaginary” data.
      // User-scoped data is still supported when no station is selected.
      if (!stationId) {
        const usId = userScopedId(key, ownerId);
        const { data: usData, error: usError } = await client
          .from("app_kv")
          .select("data, version, updated_at")
          .eq("id", usId)
          .eq("owner_id", ownerId)
          .maybeSingle();
        if (usError) throw usError;
        if (usData?.data != null) {
          const value = decodeRow<T>(usData.data);
          if (value != null) {
            inStep(
              key,
              stationId,
              value,
              (usData.version as number) ?? 1,
              usData.updated_at as string | undefined,
            );
            this.memoryCache.set(ck, { value, ts: Date.now() });
            writeCache(key, value, ownerId, stationId);
            if (typeof usData.data === "string")
              this.set(key, value, stationId).catch(() => {});
            return value;
          }
        }

        // Legacy bare-key data is only safe for an unscoped/combined view.
        if (key !== usId) {
          const { data: legacy } = await client
            .from("app_kv")
            .select("data, version, updated_at")
            .eq("id", key)
            .eq("owner_id", ownerId)
            .maybeSingle();
          if (legacy?.data != null) {
            const value = decodeRow<T>(legacy.data);
            if (value != null) {
              inStep(
                key,
                stationId,
                value,
                (legacy.version as number) ?? 1,
                legacy.updated_at as string | undefined,
              );
              this.memoryCache.set(ck, { value, ts: Date.now() });
              writeCache(key, value, ownerId, stationId);
              this.set(key, value, stationId).catch(() => {});
              return value;
            }
          }
        }
      }

      // Online + no row means “no authoritative value”. Only use the cache
      // when the browser is genuinely offline.
      if (browserOnline) {
        return null;
      }
      // Offline: prefer the session checkpoint, which holds only values this
      // session actually observed within SESSION_CHECKPOINT_WINDOW_MS before
      // the link dropped. Going straight to the account's persisted cache is
      // what made a reconnect resume with days-old figures presented as
      // "where you left off".
      const resumed = readCheckpointWithinWindow<T>(key);
      return resumed ?? readCache<T>(key, ownerId || "anonymous", stationId);
    } catch (err) {
      if (browserOnline && isTransientCloudError(err)) {
        throw err;
      }
      console.warn(
        `[CloudStorage] get failed for key="${key}" stationId="${stationId ?? ""}":`,
        err,
      );
      if (browserOnline) return null;
      // Offline: prefer the session checkpoint, which holds only values this
      // session actually observed within SESSION_CHECKPOINT_WINDOW_MS before
      // the link dropped. Going straight to the account's persisted cache is
      // what made a reconnect resume with days-old figures presented as
      // "where you left off".
      const resumed = readCheckpointWithinWindow<T>(key);
      return resumed ?? readCache<T>(key, ownerId || "anonymous", stationId);
    }
  }

  /**
   * Persist a value to cloud (app_kv) with optimistic concurrency. Also
   * writes the local cache so subsequent reads are instant and offline-capable.
   *
   * MULTI-DEVICE CONFLICT RESOLUTION: this uses the `upsert_app_kv_versioned`
   * RPC so a write only applies when the row's current version matches the
   * version we last READ (via get()). If another device wrote a newer revision
   * in between, the RPC returns `{ ok: false, data: <remote> }` and we MERGE
   * our edit into the remote value (deep-merge objects; for arrays of records,
   * union-by-id keeping the most recent), then retry once. This prevents the
   * "two devices open → uncertain which data to rely on → silent overwrite"
   * problem. When the RPC is unavailable (older DB without migration 020),
   * we fall back to a plain upsert (last-writer-wins) so the app never breaks.
   *
   * When `stationId` is provided, writes the station-scoped row and sets the
   * `station_id` column so station-filtered queries work. The legacy bare-key
   * row (if any) is left in place for combined-view reads; it is NOT deleted.
   */
  async set<T = Json>(
    key: string,
    value: T,
    stationId?: string,
    options?: {
      throwOnFailure?: boolean;
      /** The caller shows this value itself. */
      quiet?: boolean;
    },
  ): Promise<void> {
    if (!options?.quiet) this.tellScreens(key, stationId, value);
    const ownerId = await currentUserId();
    const logicalKey = versionKey(key, stationId);
    const ck = scopedCacheKey(key, ownerId || "anonymous", stationId);
    writeCache(key, value, ownerId, stationId);
    this.memoryCache.set(ck, { value, ts: Date.now() });
    // Record the write in this session's checkpoint so a disconnect right after
    // the edit resumes with the edited value rather than the pre-edit one.
    checkpointEntry(logicalKey, value);
    if (!ownerId) {
      // Unauthenticated — cache locally only, but DO queue so the write
      // reaches the cloud once a session is restored.
      enqueueSet(
        key,
        value as unknown as Json,
        ownerId || "anonymous",
        stationId,
      );
      if (options?.throwOnFailure) {
        throw new Error("Cloud storage requires an authenticated session.");
      }
      return;
    }

    // One write at a time per record: two at once clashed with each other.
    const vk = versionKey(key, stationId);
    const turn = (this.lastTurn.get(vk) ?? 0) + 1;
    this.lastTurn.set(vk, turn);
    const before = this.writing.get(vk) ?? Promise.resolve();
    const run = before.then(async () => {
      // A newer value is waiting behind this one, and holds everything in it.
      if (this.lastTurn.get(vk) !== turn && !options?.throwOnFailure) return;
      await this.write(key, value, ownerId, stationId, turn, options);
    });
    const settled = run.catch(() => {});
    this.writing.set(vk, settled);
    void settled.then(() => {
      if (this.writing.get(vk) !== settled) return;
      this.writing.delete(vk);
      this.deliverHeld(vk, rowId(key, ownerId, stationId));
    });
    await run;
  }

  /** Changes waiting to be written to the activity log, per station. */
  private noted = new Map<string, Activity[]>();
  private notedTimer: ReturnType<typeof setTimeout> | null = null;
  private noteChange(
    key: string,
    stationId: string | undefined,
    base: string,
    after: unknown,
  ): void {
    if (!stationId || !isLogged(key)) return;
    try {
      const found = describeChange(key, JSON.parse(base), after);
      if (!found.length) return;
      const at = new Date().toISOString();
      const list = this.noted.get(stationId) ?? [];
      list.push(
        ...found.map((f, i) => ({
          ...f,
          id: `ac_${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 6)}`,
          at,
          by: actorName(),
        })),
      );
      this.noted.set(stationId, list);
      // Together, a little later: a log must not double the traffic.
      this.notedTimer ??= setTimeout(() => void this.writeNotes(), 6_000);
    } catch {
      /* a change that cannot be described is still saved */
    }
  }
  async writeNotes(): Promise<void> {
    if (this.notedTimer) clearTimeout(this.notedTimer);
    this.notedTimer = null;
    const all = [...this.noted];
    this.noted.clear();
    for (const [stationId, more] of all) {
      // The station's rules and webhooks; see `useStationRules`.
      if (typeof window !== "undefined")
        window.dispatchEvent(
          new CustomEvent("fuelpro:activity", {
            detail: { stationId, items: more },
          }),
        );
      const key = logKey(more[0].at.slice(0, 7));
      const now = await this.get<unknown>(key, stationId).catch(() => null);
      await this.set(key, withActivities(now, more), stationId).catch(() => {});
    }
  }

  /** Writes in progress, per record. */
  private writing = new Map<string, Promise<void>>();
  private lastTurn = new Map<string, number>();

  private async write<T>(
    key: string,
    value: T,
    ownerId: string,
    stationId: string | undefined,
    turn: number,
    options?: { throwOnFailure?: boolean },
  ): Promise<void> {
    const vk = versionKey(key, stationId);
    const scopedId = rowId(key, ownerId, stationId);
    const writeStartedAt = Date.now();
    let next = value;
    // -1 never matches: a record this device has not read yet must come back
    // as a clash and be joined. Sending nothing replaced it without a check.
    const behind = this.behind.get(vk);
    const late = behind !== undefined && behind.turn < turn;
    let expected = late ? -1 : (knownVersions.get(vk)?.version ?? -1);
    const base = (late ? behind.base : baseValues.get(vk)) ?? null;
    // Nothing new. Two devices used to answer each other's saves for ever.
    if (!late && base != null && expected > 0) {
      const raw = JSON.stringify(value);
      if (raw === base || sameValue(JSON.parse(raw), JSON.parse(base))) {
        this.dequeueKey(key, stationId, ownerId, writeStartedAt);
        return;
      }
    }
    try {
      const client = getSupabaseClient();
      for (let attempt = 0; ; attempt++) {
        const { data, error } = await withRetry(
          async () =>
            client.rpc("upsert_app_kv_versioned", {
              p_id: scopedId,
              p_owner_id: ownerId,
              p_station_id: stationId ?? null,
              p_collection: COLLECTION,
              p_data: storedForm(key, next) as unknown as Json,
              p_expected_version: expected,
            }),
          { maxAttempts: 4, baseDelayMs: 400, maxDelayMs: 8000 },
        );
        // Never fall back to an unchecked write: it could replace newer data.
        if (error) throw error;
        const answer = (data ?? {}) as {
          ok?: boolean;
          data?: unknown;
          version?: number;
        };
        if (answer.ok !== false) {
          if (typeof answer.version === "number")
            inStep(key, stationId, next, answer.version);
          if (base != null) this.noteChange(key, stationId, base, next);
          // The very first entry of a list, unlike a list of ready-made ones.
          else if (
            answer.version === 1 &&
            Array.isArray(next) &&
            next.length === 1
          )
            this.noteChange(key, stationId, "[]", next);
          break;
        }
        if (attempt >= 4) throw new Error("This record keeps changing.");
        const remote = decodeRow<T>(answer.data);
        if (remote != null) next = joinEdits(key, base, remote, value) as T;
        expected = Number(answer.version) || -1;
      }
      if (next !== value) {
        writeCache(key, next, ownerId, stationId);
        this.memoryCache.set(scopedCacheKey(key, ownerId, stationId), {
          value: next,
          ts: Date.now(),
        });
        // An edit made while this was being saved is joined when it is saved.
        if (!this.show(key, stationId, next)) {
          // No screen took the joined value, so they still hold ours.
          knownVersions.set(vk, { version: -1 });
          baseValues.set(vk, JSON.stringify(value));
        }
      }
      if (late) this.behind.delete(vk);
      // Remove only waiting writes from before this one; a newer offline edit
      // made meanwhile must stay in the queue.
      this.dequeueKey(key, stationId, ownerId, writeStartedAt);
    } catch (err) {
      console.warn(
        `[CloudStorage] set failed for "${key}", queued for offline retry:`,
        err,
      );
      enqueueSet(key, next as unknown as Json, ownerId, stationId);
      if (options?.throwOnFailure) {
        throw err instanceof Error ? err : new Error("Cloud write failed.");
      }
    }
  }

  /**
   * Station-scoped authoritative read.
   *
   * Unlike `get()`, this NEVER falls back to a user-scoped, legacy bare-key,
   * session-checkpoint or localStorage value when the station row is absent or
   * the network read fails. Callers that render OPERATIONAL data (pump prices,
   * pricing mode, fuel catalog) must not present another scope's value as this
   * station's current state, so a missing row is returned as `null` and a
   * failure is thrown for the caller to surface.
   *
   * A genuinely offline browser is the one exception: the station-scoped cache
   * is returned so the app stays usable without a connection.
   */
  async getStationAuthoritative<T = Json>(
    key: string,
    stationId: string,
  ): Promise<T | null> {
    if (!stationId) {
      throw new Error("A station is required for an authoritative read.");
    }

    const ownerId = await currentUserId();
    if (!ownerId) {
      throw new Error("Cloud storage requires an authenticated session.");
    }

    const browserOnline =
      typeof navigator === "undefined" ? true : navigator.onLine !== false;

    try {
      const client = getSupabaseClient();
      const scopedId = rowId(key, ownerId, stationId);
      const { data, error } = await client
        .from("app_kv")
        .select("data, version, updated_at")
        .eq("id", scopedId)
        .eq("owner_id", ownerId)
        .maybeSingle();
      if (error) throw error;

      if (data?.data != null) {
        const value = decodeRow<T>(data.data);
        if (value != null) {
          inStep(
            key,
            stationId,
            value,
            (data.version as number) ?? 1,
            data.updated_at as string | undefined,
          );
          const ck = scopedCacheKey(key, ownerId, stationId);
          this.memoryCache.set(ck, { value, ts: Date.now() });
          writeCache(key, value, ownerId, stationId);
          if (typeof data.data === "string") {
            this.set(key, value, stationId).catch(() => {});
          }
          return value;
        }
      }

      // Online + no row = genuinely unconfigured. Report unknown rather than
      // borrowing a value from another scope.
      if (browserOnline) return null;
      return readCache<T>(key, ownerId, stationId);
    } catch (err) {
      console.warn(
        `[CloudStorage] authoritative read failed for key="${key}" stationId="${stationId}":`,
        err,
      );
      // Never substitute another scope's value. Offline reads may still use the
      // station-scoped cache; online failures are surfaced to the caller.
      if (browserOnline) {
        throw err instanceof Error
          ? err
          : new Error("Authoritative station data is unavailable.");
      }
      return readCache<T>(key, ownerId, stationId);
    }
  }

  /**
   * Station-scoped authoritative write.
   *
   * Persists to the station row and only then refreshes the local cache, and
   * throws when the cloud write cannot be confirmed. Operational settings
   * (pricing mode) must not appear saved while the authoritative row is
   * unchanged, so the offline queue is deliberately bypassed here.
   */
  async setStationAuthoritative<T = Json>(
    key: string,
    value: T,
    stationId: string,
  ): Promise<void> {
    if (!stationId) {
      throw new Error("A station is required for an authoritative write.");
    }

    const ownerId = await currentUserId();
    if (!ownerId) {
      throw new Error("Cloud storage requires an authenticated session.");
    }

    const scopedId = rowId(key, ownerId, stationId);
    const stored = storedForm(key, value);
    const expected = knownVersions.get(versionKey(key, stationId));
    const expectedVersion = expected?.version ?? null;
    const client = getSupabaseClient();

    const { data: rpcData, error: rpcError } = await withRetry(async () =>
      client.rpc("upsert_app_kv_versioned", {
        p_id: scopedId,
        p_owner_id: ownerId,
        p_station_id: stationId,
        p_collection: COLLECTION,
        p_data: stored as unknown as Json,
        p_expected_version: expectedVersion,
      }),
    );
    if (rpcError) throw rpcError;

    // A version conflict means another device changed this station's
    // authoritative value. Report it instead of silently overwriting.
    if (rpcData && (rpcData as { ok?: boolean }).ok === false) {
      throw new Error(
        "This station's settings changed on another device. Reload and try again.",
      );
    }

    const newVersion = (rpcData as { version?: number })?.version;
    if (typeof newVersion === "number") {
      knownVersions.set(versionKey(key, stationId), { version: newVersion });
    } else {
      const { data: cur } = await client
        .from("app_kv")
        .select("version, updated_at")
        .eq("id", scopedId)
        .eq("owner_id", ownerId)
        .maybeSingle();
      if (cur) {
        knownVersions.set(versionKey(key, stationId), {
          version: (cur.version as number) ?? 1,
          updatedAt: cur.updated_at as string | undefined,
        });
      }
    }

    // Cache only after the authoritative write is confirmed.
    const ck = scopedCacheKey(key, ownerId, stationId);
    this.memoryCache.set(ck, { value, ts: Date.now() });
    writeCache(key, value, ownerId, stationId);
  }

  /** Delete from cloud + cache. */
  async delete(key: string, stationId?: string): Promise<void> {
    const ownerId = await currentUserId();
    const cacheOwner = ownerId || "anonymous";
    const ck = scopedCacheKey(key, cacheOwner, stationId);
    clearCache(key, cacheOwner, stationId);
    this.memoryCache.delete(ck);
    if (!ownerId) {
      enqueueDelete(key, "anonymous", stationId);
      return;
    }
    const deleteStartedAt = Date.now();
    try {
      const client = getSupabaseClient();
      const scopedId = rowId(key, ownerId, stationId);
      const { error } = await client
        .from("app_kv")
        .delete()
        .eq("id", scopedId)
        .eq("owner_id", ownerId);
      if (error) throw error;
      // Also clean up a legacy bare-key row if one exists for this owner.
      if (scopedId !== key) {
        await client
          .from("app_kv")
          .delete()
          .eq("id", key)
          .eq("owner_id", ownerId);
      }
      this.dequeueKey(key, stationId, ownerId, deleteStartedAt);
    } catch (err) {
      console.warn(
        `[CloudStorage] delete failed for "${key}", queued for offline retry:`,
        err,
      );
      enqueueDelete(key, ownerId || "anonymous", stationId);
    }
  }

  /** Remove any queued op for a key (called after a successful write). */
  private dequeueKey(
    key: string,
    stationId?: string,
    ownerId?: string,
    maxTs?: number,
  ): void {
    const q = readQueue().filter(
      (op) =>
        !(
          op.key === key &&
          op.stationId === stationId &&
          (!ownerId || op.ownerId === ownerId) &&
          (maxTs == null || op.ts <= maxTs)
        ),
    );
    writeQueue(q);
  }

  /**
   * Flush the offline write queue. Called automatically on `online` events,
   * visibility change, and a periodic timer. Each queued op is replayed in
   * order; successfully-applied ops are removed. Returns the number of ops
   * still pending (0 = fully synced).
   *
   * After a successful flush the in-memory cache is invalidated for the
   * affected keys and a `cloudStorageSynced` CustomEvent is dispatched so any
   * listening component re-fetches and re-renders with the now-synced data —
   * this is what makes offline edits "take effect immediately when back
   * online" without requiring a manual refresh.
   */
  async flushOfflineQueue(): Promise<number> {
    const queue = readQueue();
    if (queue.length === 0) return 0;
    const ownerId = await currentUserId();
    if (!ownerId) return queue.length;

    // Snapshot only the currently queued operations. Remove each successful
    // operation by its exact timestamp after the server accepts it. This is
    // important because a user can create a NEW offline edit while an older
    // queued request is awaiting Supabase; replacing the whole queue at the
    // end would otherwise erase that newer edit.
    const activeQueue = queue.filter((op) => op.ownerId === ownerId);
    let succeeded = 0;
    const flushedKeys: string[] = [];

    for (const op of activeQueue) {
      try {
        await withRetry(
          async () => {
            const client = getSupabaseClient();
            const scopedId = rowId(op.key, ownerId, op.stationId);

            if (op.op === "set") {
              // Read the latest server revision before replaying an offline
              // snapshot. Never use expected_version=null here: doing so can
              // overwrite an edit made online while this device was offline.
              const { data: remoteRow, error: readError } = await client
                .from("app_kv")
                .select("data, version, updated_at")
                .eq("id", scopedId)
                .eq("owner_id", ownerId)
                .maybeSingle();
              if (readError) throw readError;

              let replayValue = op.value as Json;
              const expectedVersion =
                remoteRow?.version != null ? Number(remoteRow.version) : null;
              if (remoteRow?.data != null) {
                const remote = decodeRow<Json>(remoteRow.data);
                if (remote != null)
                  replayValue = joinEdits(
                    op.key,
                    op.base ?? null,
                    remote,
                    op.value,
                  ) as Json;
              }

              const stored = storedForm(op.key, replayValue);
              const { data: answer, error: rpcError } = await client.rpc(
                "upsert_app_kv_versioned",
                {
                  p_id: scopedId,
                  p_owner_id: ownerId,
                  p_station_id: op.stationId ?? null,
                  p_collection: COLLECTION,
                  p_data: stored as unknown as Json,
                  p_expected_version: expectedVersion,
                },
              );
              if (rpcError) {
                // If the versioned RPC is unavailable, do not silently overwrite
                // remote state. Keep the operation queued for a future retry.
                throw rpcError;
              }
              const result = (answer ?? {}) as {
                ok?: boolean;
                version?: number;
              };
              // Someone saved in between: read it again, or theirs is lost.
              if (result.ok === false) throw new Error("Saved elsewhere.");
              if (typeof result.version === "number")
                inStep(op.key, op.stationId, replayValue, result.version);
              this.show(op.key, op.stationId, replayValue);
            } else {
              const { error } = await client
                .from("app_kv")
                .delete()
                .eq("id", scopedId)
                .eq("owner_id", ownerId);
              if (error) throw error;
            }
          },
          { maxAttempts: 6, baseDelayMs: 500, maxDelayMs: 30000 },
        );
        succeeded++;
        flushedKeys.push(`${op.key}::${op.stationId ?? ""}`);
        removeQueuedOp(op);
        this.invalidate(op.key, op.stationId);
      } catch {
        // Keep the exact failed operation in the durable queue.
      }
    }

    const remaining = readQueue().filter((op) => op.ownerId === ownerId).length;
    if (succeeded > 0 && typeof window !== "undefined") {
      try {
        window.dispatchEvent(
          new CustomEvent("cloudStorageSynced", {
            detail: { count: succeeded, keys: flushedKeys },
          }),
        );
      } catch {}
    }
    return remaining;
  }
  /** Number of offline writes awaiting sync (for UI indicators). */
  pendingOfflineOps(): number {
    return readQueue().length;
  }

  /** Whether there are pending offline writes (synchronous, for UI gates). */
  hasOfflineWritesPending(): boolean {
    return hasPendingOfflineOps();
  }

  /**
   * Get all cloud rows for the current user (optionally filtered by collection
   * prefix on the key). Returns a map of `<key>` or `<key>__<stationId>` to
   * value; split the names with `parseBackupKey`.
   */
  async getAll<T = Json>(
    prefix?: string,
    options?: {
      /** "Could not read" must not look like "there is nothing". */
      throwOnFailure?: boolean;
    },
  ): Promise<Record<string, T>> {
    const ownerId = await currentUserId();
    if (!ownerId) {
      if (options?.throwOnFailure) throw new Error("You are signed out.");
      return {};
    }

    try {
      const client = getSupabaseClient();
      const out: Record<string, T> = {};
      // The API returns at most 1,000 rows per request, so page until a short
      // page: a single request silently cut large accounts' backups off.
      for (let from = 0; ; from += GET_ALL_PAGE) {
        // Only rows owned by this user (RLS also enforces this).
        let query = client
          .from("app_kv")
          .select("id, data")
          .eq("owner_id", ownerId);
        if (prefix) query = query.like("id", `${prefix}%`);
        const { data, error } = await query
          .order("id", { ascending: true })
          .range(from, from + GET_ALL_PAGE - 1);
        if (error) throw error;
        for (const row of data ?? [])
          out[joinStoredKey(parseRowId(row.id, ownerId))] = decodeRow<T>(
            row.data,
          ) as T;
        if ((data?.length ?? 0) < GET_ALL_PAGE) break;
      }
      return out;
    } catch (err) {
      console.warn("[cloudStorageService.getAll] failed:", err);
      if (options?.throwOnFailure) throw err;
      return {};
    }
  }

  /**
   * One-shot migration: compress ALL of the current user's existing `app_kv`
   * rows in place, so legacy uncompressed rows don't keep consuming DB storage
   * + egress. Walks every row owned by the user and re-upserts any row whose
   * `data` is not already a compressed payload (or is a double-encoded string)
   * — preserving the exact row id, station_id, and collection so RLS + realtime
   * are unaffected. Rows already compressed are skipped (no write, no egress).
   * Idempotent: already-compressed rows are skipped. Failures are non-fatal
   * (the per-row self-heal in get() still catches anything missed).
   */
  async compressAllExistingData(): Promise<{
    scanned: number;
    compressed: number;
    skipped: number;
  }> {
    const ownerId = await currentUserId();
    if (!ownerId) return { scanned: 0, compressed: 0, skipped: 0 };

    let scanned = 0;
    let compressed = 0;
    let skipped = 0;
    try {
      const client = getSupabaseClient();
      let offset = 0;
      const pageSize = 500;
      while (true) {
        const { data, error } = await client
          .from("app_kv")
          .select("id, data, station_id, version")
          .eq("owner_id", ownerId)
          .order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        const rows = (data ?? []) as Array<{
          id: string;
          data: unknown;
          station_id: string | null;
          version: number | null;
        }>;
        if (rows.length === 0) break;
        scanned += rows.length;

        for (const row of rows) {
          const unwrapped = coerceJson<unknown>(row.data);
          // Already a compressed payload (and not a double-encoded string)?
          // Skip — no write, no egress. Steady-state fast path.
          if (
            typeof row.data !== "string" &&
            unwrapped != null &&
            isCompressedPayload(unwrapped)
          ) {
            skipped++;
            continue;
          }
          if (unwrapped == null) {
            skipped++;
            continue;
          }
          const payload = compressJson(unwrapped);
          // Too small to gain anything, so there is no reason to write it.
          if (!isCompressedPayload(payload) || row.version == null) {
            skipped++;
            continue;
          }
          // Only when nobody changed the row since it was read. Writing the
          // old value back unconditionally undid edits made while this ran:
          // about 8 seconds after the first sign-in on each device.
          const { data: reply, error: upErr } = await client.rpc(
            "upsert_app_kv_versioned",
            {
              p_id: row.id,
              p_owner_id: ownerId,
              p_station_id: row.station_id ?? null,
              p_collection: COLLECTION,
              p_data: payload as unknown as Json,
              p_expected_version: row.version,
            },
          );
          if (upErr || (reply as { ok?: boolean } | null)?.ok === false) {
            skipped++;
          } else {
            compressed++;
          }
        }

        if (rows.length < pageSize) break;
        offset += pageSize;
      }
    } catch (err) {
      console.warn(
        "[CloudStorage] compressAllExistingData partial failure:",
        err,
      );
    }
    return { scanned, compressed, skipped };
  }

  /** Drop the in-memory cache (forces next get to hit cloud). */
  /**
   * Drop the departing account's offline data (memory + localStorage) and its
   * queued offline ops.
   *
   * Called on sign-out and on identity change. Without this, the next account
   * to sign in on the same browser could read the previous account's cached
   * values while offline, which is exactly the "offline shows another user's
   * data" failure. Other accounts' namespaces are left alone, so a shared
   * browser keeps each user's offline data separate. The one exception is the
   * shared `anonymous` namespace, which is purged too because it belongs to
   * nobody and is readable by anybody.
   */
  purgeUserCaches(ownerId: string): void {
    if (!ownerId) return;
    // The unauthenticated namespace is shared by EVERY visitor to this browser
    // profile (it is the fallback when no identity is resolved yet). It must be
    // dropped on every identity change, otherwise a write made while
    // unauthenticated - or read back during the window where the identity has
    // not resolved yet - would surface one person's values to the next.
    for (const doomedOwner of [ownerId, "anonymous"]) {
      const prefix = CACHE_PREFIX + doomedOwner + "__";
      for (const ck of [...this.memoryCache.keys()]) {
        if (ck.startsWith(prefix)) this.memoryCache.delete(ck);
      }
      try {
        const doomed: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(prefix)) doomed.push(k);
        }
        doomed.forEach((k) => localStorage.removeItem(k));
      } catch {
        /* localStorage unavailable */
      }
    }
    this.inflight.clear();
    // Drop this account's queued offline writes, plus any queued before an
    // identity existed (they cannot be attributed to a real account).
    writeQueue(
      readQueue().filter(
        (op) => op.ownerId !== ownerId && op.ownerId !== "anonymous",
      ),
    );
    // The in-memory user-id cache must not survive an identity change.
    if (cachedUserId === ownerId) {
      cachedUserId = null;
      userIdCacheTs = 0;
    }
    // Close the realtime channel for the departing owner so its rows can never
    // be delivered to the next account in this tab.
    if (this.muxOwnerId === ownerId) {
      this.maybeTearDownMux();
      this.muxCallbacks.clear();
      this.muxWildcardCallbacks.clear();
    }
    // The session checkpoint holds live work-in-progress for the departing
    // account; it must not seed the next one.
    clearSessionCheckpoint();
    // Drop the account-scoped business-data cache too (POS/credit/payroll/...).
    // Without this the next sign-in on a shared device could read the previous
    // user's rows from the fallback path while offline.
    clearScopedLocalForOwner(ownerId);
  }

  invalidate(key?: string, stationId?: string): void {
    if (key) {
      const ownerId = currentUserIdSync();
      this.memoryCache.delete(
        scopedCacheKey(key, ownerId || "anonymous", stationId),
      );
    } else {
      this.memoryCache.clear();
    }
  }

  /**
   * Subscribe to real-time changes on a cloud key. When another device writes
   * to the same app_kv row, the callback fires INSTANTLY with the new value —
   * no polling, no delay. Returns an unsubscribe function.
   *
   * The subscription listens for UPDATE events on app_kv rows matching the
   * computed row id (scoped by owner + station). On receipt, it invalidates
   * the memory cache (so the next get() reads fresh) and calls the callback
   * with the new data.
   */
  subscribe<T = Json>(
    key: string,
    stationId: string | undefined,
    /** Return false when unsaved typing keeps the screen from taking it. */
    callback: (value: T | null) => unknown,
  ): () => void {
    const here = `${key}|${stationId ?? ""}`;
    const cbs = this.openScreens.get(here) ?? new Set();
    this.openScreens.set(here, cbs);
    const own = callback as (value: unknown) => unknown;
    cbs.add(own);
    const stop = this.subscribeRemote(key, stationId, callback);
    return () => {
      cbs.delete(own);
      if (!cbs.size) this.openScreens.delete(here);
      stop();
    };
  }

  private openScreens = new Map<string, Set<(value: unknown) => unknown>>();

  /**
   * Records where a screen with unsaved typing refused a newer value. Its next
   * save starts from the older one, and must be joined, not written over it.
   */
  private behind = new Map<string, { base: string; turn: number }>();

  /** Hand a value to every open screen. False when one could not take it. */
  private show(key: string, stationId: string | undefined, value: unknown) {
    const screens = this.openScreens.get(`${key}|${stationId ?? ""}`);
    if (!screens?.size) return false;
    const vk = versionKey(key, stationId);
    const base = baseValues.get(vk);
    let all = true;
    for (const cb of [...screens]) if (cb(value) === false) all = false;
    if (!all && base !== undefined && !this.behind.has(vk))
      this.behind.set(vk, { base, turn: this.lastTurn.get(vk) ?? 0 });
    return all;
  }

  /** What each record was last shown as, so equal saves go round only once. */
  private told = new Map<string, string>();

  /**
   * Every screen that is open here sees a save at once, whichever screen made
   * it. Before, only other devices were told.
   */
  private tellScreens(
    key: string,
    stationId: string | undefined,
    value: unknown,
  ): void {
    const here = `${key}|${stationId ?? ""}`;
    if (!this.openScreens.has(here)) return;
    const raw = JSON.stringify(value);
    if (this.told.get(here) === raw) return;
    this.told.set(here, raw);
    queueMicrotask(() => {
      // A later save has already been shown.
      if (this.told.get(here) === raw) this.show(key, stationId, value);
    });
  }

  /** A saved record changed on another device. */
  private fromElsewhere(id: string, version: number, value: unknown): void {
    const { key, stationId } = parseRowId(id, currentUserIdSync() || "");
    const vk = versionKey(key, stationId);
    // Our own save is on its way: wait, to know which version is ours.
    if (this.writing.has(vk)) {
      this.held.set(vk, { version, value });
      return;
    }
    if (version <= (knownVersions.get(vk)?.version ?? 0)) return;
    if (!this.openScreens.has(`${key}|${stationId ?? ""}`)) return;
    this.told.set(`${key}|${stationId ?? ""}`, JSON.stringify(value));
    this.show(key, stationId, value);
    inStep(key, stationId, value, version);
  }

  private held = new Map<string, { version: number; value: unknown }>();
  private deliverHeld(vk: string, id: string): void {
    const waiting = this.held.get(vk);
    this.held.delete(vk);
    if (waiting) this.fromElsewhere(id, waiting.version, waiting.value);
  }

  /** Save. Kept for callers that wrote this before `set` told the screens. */
  async setAndShow<T = Json>(
    key: string,
    value: T,
    stationId?: string,
  ): Promise<void> {
    await this.set(key, value, stationId);
  }

  private subscribeRemote<T = Json>(
    key: string,
    stationId: string | undefined,
    callback: (value: T | null) => unknown,
  ): () => void {
    // EGRESS-SAVER: when the user has disabled Realtime (Data Manager →
    // Storage & Egress), open NO channels. Cross-device sync falls back to
    // the read-through cache + manual refresh. This is the single biggest
    // reducer of Supabase Realtime message quota (2M/month on Free plan).
    if (!this.realtimeEnabled) {
      return () => {};
    }
    let active = true;
    let unsubMux: (() => void) | null = null;

    (async () => {
      const ownerId = await currentUserId();
      if (!active || !ownerId) return;

      const cacheOwner = ownerId || "anonymous";
      const ck = scopedCacheKey(key, cacheOwner, stationId);
      const scopedId = rowId(key, ownerId, stationId);

      const cb = (newData: T | null) => {
        if (!active) return;
        // Changes arrive through `fromElsewhere`; this is a deleted record.
        if (newData != null) return;
        clearCache(key, cacheOwner, stationId);
        this.memoryCache.delete(ck);
        const vk = versionKey(key, stationId);
        if (this.writing.has(vk)) return;
        knownVersions.delete(vk);
        baseValues.delete(vk);
        callback(null);
      };

      // Use the shared owner channel (1 channel for ALL per-key
      // subscriptions) instead of opening a dedicated channel per key —
      // a major Realtime-message egress reduction.
      unsubMux = await this.muxSubscribe<T>(scopedId, ck, cb);
    })();

    return () => {
      active = false;
      if (unsubMux) unsubMux();
    };
  }

  /**
   * Subscribe to real-time changes on ALL app_kv rows for a station. Useful
   * for the FuelContext compact blob + per-component keys that share a
   * station scope. The callback receives the row id + new data for each
   * changed row.
   */
  subscribeToStation<T = Json>(
    stationId: string | undefined,
    callback: (rowId: string, value: T | null) => void,
  ): () => void {
    // EGRESS-SAVER: respect the global Realtime kill-switch (see subscribe()).
    if (!this.realtimeEnabled) {
      return () => {};
    }
    let active = true;
    let unsubMux: (() => void) | null = null;

    (async () => {
      const ownerId = await currentUserId();
      if (!active || !ownerId) return;

      // Use the shared owner-wide mux channel (wildcard) instead of opening
      // a dedicated per-station channel — one channel for the whole app.
      unsubMux = await this.muxSubscribeAll<T>((rowId, value) => {
        if (!active) return;
        // When a stationId is given, only deliver rows scoped to that station.
        if (stationId && !rowId.includes(stationId)) return;
        callback(rowId, value);
      });
    })();

    return () => {
      active = false;
      if (unsubMux) unsubMux();
    };
  }
}

export const cloudStorageService = new CloudStorageService();
export default cloudStorageService;

// ---------------------------------------------------------------------------
// GLOBAL OFFLINE-QUEUE FLUSH LISTENERS
// ---------------------------------------------------------------------------
// Wire up the browser's connectivity events so the offline write queue is
// flushed automatically as soon as the device comes back online — no user
// action required. This is the core of the "offline edits sync when back
// online" feature. A periodic safety-net timer also retries every 30s in case
// the online event doesn't fire (some mobile browsers are unreliable).

if (typeof window !== "undefined") {
  let flushInFlight = false;
  const safeFlush = () => {
    if (flushInFlight) return;
    flushInFlight = true;
    cloudStorageService
      .flushOfflineQueue()
      .catch(() => {})
      .finally(() => {
        flushInFlight = false;
      });
  };
  // At most once a minute, and only after waiting edits have been sent.
  let caughtUpAt = 0;
  const catchUp = () => {
    if (Date.now() - caughtUpAt < 60_000) return;
    caughtUpAt = Date.now();
    setTimeout(() => void cloudStorageService.catchUp(), 2500);
  };

  // 1. Browser reports connectivity is back. Minimal delay — the session is
  //    usually already valid on a reconnect; flushing immediately is what
  //    makes offline edits "take effect when back online" without lag.
  window.addEventListener("online", () => {
    setTimeout(safeFlush, 500);
    catchUp();
  });

  // 2. Tab becomes visible again (user returns to the app after being away).
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      safeFlush();
      catchUp();
    });
  }

  // 3. Periodic safety-net retry (some mobile browsers don't fire `online`
  //    reliably, and a session can be restored without a network change).
  //    Skip the retry while the tab is hidden — the `visibilitychange`
  //    listener above already flushes on return, so a backgrounded tab does
  //    zero periodic work.
  setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    safeFlush();
  }, 30_000);

  // 4. Best-effort flush on page load (handles the case where the user made
  //    offline edits, closed the tab, and reopened later while online).
  setTimeout(safeFlush, 3000);
}

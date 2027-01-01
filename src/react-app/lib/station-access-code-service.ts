/**
 * Station Access Code Service
 *
 * Allows a station OWNER to create a username + password "access code" linked
 * to a team-member role, so a team member can access the station data WITHOUT
 * signing up for their own account. The owner shares a link
 * (/#/station-access) where the member enters the username + password to gain
 * restricted access (read-only or tab-limited, set by the owner).
 *
 * STORAGE: the dedicated `station_access_codes` Supabase table (migration
 * 021), with RLS so the owner (auth.uid() = owner_id) can CRUD their own
 * codes. The member-side login calls the `verify_access_code` SECURITY
 * DEFINER RPC, which an UNAUTHENTICATED member can invoke to validate
 * credentials across the RLS boundary (the member has no Supabase session).
 *
 * HISTORY: codes were previously stored in app_kv under the owner's owner_id.
 * That broke member login because (a) app_kv RLS (`owner_id = auth.uid()`)
 * blocked the unauthenticated member from reading the owner's row, and
 * (b) app_kv values are now gzip-compressed, so server-side validation was
 * impossible. On first load the owner's existing app_kv codes are migrated
 * into the new table (see `migrateFromAppKv`).
 *
 * SECURITY NOTE: this is a convenience feature for low-sensitivity station
 * data access (shifts, sales, pumps). The password is hashed (SHA-256) before
 * storage and NEVER returned by the verify RPC. It is NOT a replacement for
 * full Supabase Auth. The owner can revoke access at any time.
 */

import { getSupabaseClient } from "@/supabase/client";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import {
  ACCESS_MODES as CANONICAL_ACCESS_MODES,
  ACCESS_MODE_CAPABILITIES,
  accessModeLabel,
  modeToReadOnly,
  normalizeAccessCapabilities,
  normalizeAccessMode,
  resolveAccessMode,
  resolveSessionAccessMode,
  type AccessCapability,
  type AccessMode as CanonicalAccessMode,
} from "@/react-app/lib/access-mode";

const ACCESS_CODES_KEY = "station_access_codes";
const TABLE = "station_access_codes";

/** Member access mode — the OWNER decides per member.
 *   'read' -> read-only snapshot viewer (no changes).
 *   'edit' -> edit-only: can add/update records in allowed tabs, saved to
 *             the owner's main-site data, but CANNOT delete/revoke/share or
 *             touch settings/admin.
 *   'full' -> normal mode: full CRUD within allowed tabs, activity saved to
 *             the owner's main-site data (like an ordinary user).
 */
export type AccessMode = CanonicalAccessMode;

export const ACCESS_MODES: AccessMode[] = CANONICAL_ACCESS_MODES;

/**
 * Resolve a member's effective access mode from a login/RPC result.
 *
 * SECURITY: `access_mode` is returned only after migration 028. Before that
 * the RPC only knows `read_only` — collapsing edit/full into "full" would be
 * an unintended privilege ESCALATION. We default to the SAFEST mode ("read")
 * whenever the live RPC cannot report the true mode; the owner applies 028 to
 * restore exact edit/full behavior.
 *
 * Delegates to the canonical resolver so the RPC result, the DB row and the
 * redeemed session can never be interpreted differently.
 */
export function resolveMemberSessionMode(
  result: { accessMode?: unknown; readOnly?: boolean } | null | undefined,
): AccessMode {
  // Session path uses the escalate-safe resolver: a missing access_mode means
  // the live RPC predates 028 and could not report the true mode, so we resolve
  // to "read" rather than inferring "full" from readOnly=false.
  return resolveSessionAccessMode(result);
}

export { accessModeLabel, normalizeAccessMode };

export interface StationAccessCode {
  id: string;
  username: string; // must be unique per station
  passwordHash: string; // SHA-256 hex
  memberName: string;
  memberRole: string; // e.g. "Manager", "Cashier", "Attendant"
  // Restrictions: which tabs this member can access. Empty = all tabs.
  allowedTabs: string[];
  // If true, the member can only VIEW data (no edits). Recommended.
  readOnly: boolean;
  enabled: boolean;
  createdAt: number;
  lastAccessedAt: number | null;
  accessCount: number;
  /** Owner-decided mode: read / edit / full. Backs `readOnly` (read ->
   *  readOnly true; edit/full -> readOnly false). */
  accessMode: AccessMode;
  /** Owner-authored restriction ON TOP of the level. Empty = unrestricted. */
  scopeTabs?: string[];
  scopeCapabilities?: AccessCapability[];
}

// A lightweight session for a member who logged in via access code.
export interface StationAccessSession {
  accessCodeId: string;
  memberName: string;
  memberRole: string;
  allowedTabs: string[];
  readOnly: boolean;
  stationId: string;
  stationOwnerId: string; // the owner whose data we're viewing
  loginTime: number;
  /** Owner-decided mode: read / edit / full. */
  accessMode?: AccessMode;
  /** Owner-authored restriction ON TOP of the level. Empty = unrestricted. */
  scopeTabs?: string[];
  scopeCapabilities?: AccessCapability[];
  /** The server's pass for reading the figures; it runs out. */
  pass?: string;
  /** How this session was established: "code" (username+password access
   *  code) or "qr-grant" (a Company QR / shared grant link). */
  method?: "code" | "qr-grant";
  /** For qr-grant sessions: the server-enforced expiry (ms epoch). The
   *  viewer can show a countdown, but expiry is enforced by the RPC. */
  grantExpiresAt?: number | null;
  /** For qr-grant sessions: the exact grant code redeemed. Lets a page
   *  refresh resume the SAME session instead of redeeming (and consuming a
   *  use of) the link again. */
  grantCode?: string;
  /** For qr-grant sessions: the id that redeeming the link gave. */
  grantId?: string;
}

const SESSION_STORAGE_KEY = "fuelpro_station_access_session";

async function sha256(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Map a DB row (snake_case) -> the StationAccessCode shape callers expect.

function rowToCode(r: {
  id: string;
  username: string;
  password_hash: string;
  member_name: string | null;
  member_role: string | null;
  allowed_tabs: unknown;
  read_only: boolean | null;
  enabled: boolean | null;
  created_at: string;
  last_accessed_at: string | null;
  access_count: number | null;
  access_mode?: unknown;
}): StationAccessCode {
  const mode = resolveAccessMode(r);
  return {
    id: r.id,
    username: r.username,
    passwordHash: r.password_hash,
    memberName: r.member_name ?? "",
    memberRole: r.member_role ?? "Staff",
    allowedTabs: Array.isArray(r.allowed_tabs)
      ? (r.allowed_tabs as string[])
      : [],
    readOnly: modeToReadOnly(mode),
    enabled: r.enabled ?? true,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
    lastAccessedAt: r.last_accessed_at
      ? new Date(r.last_accessed_at).getTime()
      : null,
    accessCount: r.access_count ?? 0,
    accessMode: mode,
    scopeTabs: Array.isArray((r as Record<string, unknown>).scope_tabs)
      ? ((r as Record<string, unknown>).scope_tabs as string[])
      : [],
    scopeCapabilities: normalizeAccessCapabilities(
      (r as Record<string, unknown>).scope_capabilities,
    ),
  };
}

/**
 * One-time migration: if the owner has codes in the legacy app_kv blob but
 * none in the new table yet, copy them over so existing access codes keep
 * working. Idempotent (only runs when the table is empty for this station).
 */
async function migrateFromAppKvIfNeeded(
  ownerId: string,
  stationId?: string,
): Promise<void> {
  if (!stationId) return;
  try {
    const client = getSupabaseClient();
    // If the table already has rows for this station, nothing to migrate.
    const { count, error: countErr } = await client
      .from(TABLE)
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("station_id", stationId);
    if (countErr) return;
    if ((count ?? 0) > 0) return;

    // Read the legacy app_kv blob (decompresses transparently).
    const legacy = await cloudStorageService.get<StationAccessCode[]>(
      ACCESS_CODES_KEY,
      stationId,
    );
    if (!Array.isArray(legacy) || legacy.length === 0) return;

    const rows = legacy.map((c) => ({
      id: c.id,
      station_id: stationId,
      owner_id: ownerId,
      username: c.username.toLowerCase(),
      password_hash: c.passwordHash,
      member_name: c.memberName,
      member_role: c.memberRole,
      allowed_tabs: c.allowedTabs,
      read_only: c.readOnly,
      enabled: c.enabled,
      created_at: new Date(c.createdAt).toISOString(),
      last_accessed_at: c.lastAccessedAt
        ? new Date(c.lastAccessedAt).toISOString()
        : null,
      access_count: c.accessCount,
    }));
    const { error } = await client.from(TABLE).upsert(rows, {
      onConflict: "id",
      ignoreDuplicates: false,
    });
    if (error) {
      console.warn("[access-codes] migration insert failed:", error.message);
    }
  } catch (e) {
    console.warn("[access-codes] migration skipped:", e);
  }
}

export async function getAccessCodes(
  stationId?: string,
): Promise<StationAccessCode[]> {
  if (!stationId) return [];
  try {
    const client = getSupabaseClient();
    const { data: session } = await client.auth.getSession();
    const ownerId = session?.session?.user?.id;
    if (!ownerId) return [];

    // Migrate legacy app_kv codes into the table on first load.
    await migrateFromAppKvIfNeeded(ownerId, stationId);

    const { data, error } = await client
      .from(TABLE)
      .select("*")
      .eq("owner_id", ownerId)
      .eq("station_id", stationId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    if (!Array.isArray(data)) return [];
    return data.map(rowToCode);
  } catch (e) {
    console.warn("[access-codes] getAccessCodes failed:", e);
    return [];
  }
}

export async function createAccessCode(
  params: {
    username: string;
    password: string;
    memberName: string;
    memberRole: string;
    allowedTabs: string[];
    readOnly: boolean;
    /** Owner-decided mode: read / edit / full. Defaults to read. */
    accessMode?: AccessMode;
    /** Optional capability restriction; may only NARROW the level. */
    scopeCapabilities?: AccessCapability[];
  },
  stationId?: string,
): Promise<StationAccessCode> {
  if (!stationId) {
    throw new Error("No station selected.");
  }
  const client = getSupabaseClient();
  const { data: session } = await client.auth.getSession();
  const ownerId = session?.session?.user?.id;
  if (!ownerId) {
    throw new Error("You must be signed in to create an access code.");
  }
  const username = params.username.trim().toLowerCase();
  if (params.password.length < 4) {
    throw new Error("Password must be at least 4 characters.");
  }

  // Ensure username is unique for this station (the unique index enforces it,
  // but we surface a friendly error before hitting the constraint).
  const { data: existing } = await client
    .from(TABLE)
    .select("id")
    .eq("owner_id", ownerId)
    .eq("station_id", stationId)
    .eq("username", username)
    .maybeSingle();
  if (existing) {
    throw new Error("Username already exists. Choose a different username.");
  }

  const id = `access_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const passwordHash = await sha256(params.password);
  const mode = resolveAccessMode(params);
  // Scope may only NARROW the level — intersect with the mode ceiling so a
  // code can never be stored with a capability its level forbids.
  const scopeCapabilities = normalizeAccessCapabilities(
    params.scopeCapabilities,
  ).filter((c) => ACCESS_MODE_CAPABILITIES[mode].includes(c));
  const row = {
    id,
    station_id: stationId,
    owner_id: ownerId,
    username,
    password_hash: passwordHash,
    member_name: params.memberName.trim(),
    member_role: params.memberRole,
    allowed_tabs: params.allowedTabs,
    read_only: modeToReadOnly(mode),
    access_mode: mode,
    scope_tabs: params.allowedTabs,
    scope_capabilities: scopeCapabilities,
    enabled: true,
  };
  // Prefer the full row (access_mode column, migration 028). If the live DB
  // hasn't been migrated yet (42703 unknown column), fall back to the legacy
  // shape so creating codes NEVER breaks on an older schema.
  const { error } = await client.from(TABLE).insert(row);
  if (error) {
    if (error.code === "23505") {
      throw new Error("Username already exists. Choose a different username.");
    }
    // Pre-migration-028 schema: the `access_mode` column does not exist.
    // Retry with the legacy row shape for EVERY mode (not just read) — the
    // mode still works in-app because the app_kv mirror below carries
    // `accessMode`; the DB column only mirrors it for cross-device reads.
    if (
      error.code === "42703" ||
      String(error.message).includes("access_mode") ||
      /scope_/.test(String(error.message))
    ) {
      const {
        id: _id,
        access_mode: _am,
        scope_tabs: _st,
        scope_capabilities: _sc,
        ...legacyRow
      } = row;
      const { error: legacyErr } = await client.from(TABLE).insert(legacyRow);
      if (legacyErr) {
        throw new Error(legacyErr.message || "Failed to create access code.");
      }
    } else {
      throw new Error(error.message || "Failed to create access code.");
    }
  }

  // Also mirror to the legacy app_kv blob so any older build still reading
  // from app_kv sees the new code (harmless; the table is now authoritative).
  try {
    const legacy = await cloudStorageService.get<StationAccessCode[]>(
      ACCESS_CODES_KEY,
      stationId,
    );
    const code: StationAccessCode = {
      id,
      username,
      passwordHash,
      memberName: params.memberName.trim(),
      memberRole: params.memberRole,
      allowedTabs: params.allowedTabs,
      readOnly: modeToReadOnly(mode),
      enabled: true,
      createdAt: Date.now(),
      lastAccessedAt: null,
      accessCount: 0,
      accessMode: mode,
    };
    await cloudStorageService.set(
      ACCESS_CODES_KEY,
      [...(Array.isArray(legacy) ? legacy : []), code],
      stationId,
    );
  } catch {
    /* mirroring is best-effort */
  }

  return rowToCode({
    ...row,
    created_at: new Date().toISOString(),
    last_accessed_at: null,
    access_count: 0,
  });
}

export async function deleteAccessCode(
  id: string,
  stationId?: string,
): Promise<void> {
  const client = getSupabaseClient();
  const { data: session } = await client.auth.getSession();
  const ownerId = session?.session?.user?.id;
  if (!ownerId) return;
  const { error } = await client
    .from(TABLE)
    .delete()
    .eq("id", id)
    .eq("owner_id", ownerId);
  if (error) throw new Error(error.message);

  // Mirror deletion to the legacy app_kv blob.
  if (stationId) {
    try {
      const legacy = await cloudStorageService.get<StationAccessCode[]>(
        ACCESS_CODES_KEY,
        stationId,
      );
      if (Array.isArray(legacy)) {
        await cloudStorageService.set(
          ACCESS_CODES_KEY,
          legacy.filter((c) => c.id !== id),
          stationId,
        );
      }
    } catch {
      /* best-effort */
    }
  }
}

export async function toggleAccessCode(
  id: string,
  stationId?: string,
): Promise<void> {
  const client = getSupabaseClient();
  const { data: session } = await client.auth.getSession();
  const ownerId = session?.session?.user?.id;
  if (!ownerId) return;
  // Read current enabled state, then flip it.
  const { data, error } = await client
    .from(TABLE)
    .select("enabled")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return;
  const { error: updErr } = await client
    .from(TABLE)
    .update({ enabled: !data.enabled })
    .eq("id", id)
    .eq("owner_id", ownerId);
  if (updErr) throw new Error(updErr.message);

  // Mirror to legacy app_kv blob.
  if (stationId) {
    try {
      const legacy = await cloudStorageService.get<StationAccessCode[]>(
        ACCESS_CODES_KEY,
        stationId,
      );
      if (Array.isArray(legacy)) {
        await cloudStorageService.set(
          ACCESS_CODES_KEY,
          legacy.map((c) =>
            c.id === id ? { ...c, enabled: !data.enabled } : c,
          ),
          stationId,
        );
      }
    } catch {
      /* best-effort */
    }
  }
}

/** Owner: change a member's access mode (read / edit / full). */
export async function updateAccessCodeMode(
  id: string,
  mode: AccessMode,
  stationId?: string,
): Promise<void> {
  const m = normalizeAccessMode(mode);
  const client = getSupabaseClient();
  const { data: session } = await client.auth.getSession();
  const ownerId = session?.session?.user?.id;
  if (!ownerId) return;
  const { error } = await client
    .from(TABLE)
    .update({ access_mode: m, read_only: modeToReadOnly(m) })
    .eq("id", id)
    .eq("owner_id", ownerId);
  if (error) {
    // Old schema without access_mode (pre-migration 028): only read_only can
    // be persisted. edit/full collapse to "not read-only".
    if (
      error.code === "42703" ||
      String(error.message).includes("access_mode")
    ) {
      const { error: legacyErr } = await client
        .from(TABLE)
        .update({ read_only: modeToReadOnly(m) })
        .eq("id", id)
        .eq("owner_id", ownerId);
      if (legacyErr) throw new Error(legacyErr.message);
      return;
    }
    throw new Error(error.message);
  }

  // Mirror to legacy app_kv blob.
  if (stationId) {
    try {
      const legacy = await cloudStorageService.get<StationAccessCode[]>(
        ACCESS_CODES_KEY,
        stationId,
      );
      if (Array.isArray(legacy)) {
        await cloudStorageService.set(
          ACCESS_CODES_KEY,
          legacy.map((c) =>
            c.id === id
              ? { ...c, accessMode: m, readOnly: modeToReadOnly(m) }
              : c,
          ),
          stationId,
        );
      }
    } catch {
      /* best-effort */
    }
  }
}

/** Member edit inbox key for a tab — the owner-side merge source. */
export function memberEditsKey(
  tab: string,
  ownerId: string,
  stationId: string,
) {
  return `member_edits_${tab}__${ownerId}__${stationId}`;
}

export interface MemberEditEntry {
  ts: string;
  tab: string;
  by: string;
  payload: Record<string, unknown>;
}

/**
 * Member: apply an edit to the OWNER's main-site data. The edit is pushed
 * into the owner's per-tab "member edits inbox" via the SECURITY DEFINER RPC
 * `member_apply` (validates the member's code + mode + allowed tabs + expiry).
 * The owner's app merges this inbox into the canonical cloud keys when it next
 * publishes/refreshes, so the member's activity is genuinely saved to the main
 * site. Works with no Supabase session (member logs in via access code).
 */
export async function applyMemberEdit(params: {
  ownerId: string;
  stationId: string;
  accessCodeId: string;
  tab: string;
  payload: Record<string, unknown>;
}): Promise<{ ok: boolean; inboxCount?: number; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc("member_apply", {
    p_owner_id: params.ownerId,
    p_station_id: params.stationId,
    p_access_code_id: params.accessCodeId,
    p_tab: params.tab,
    p_payload: params.payload as unknown as Record<string, unknown>,
  });
  if (error) {
    const code = error.code || "";
    if (
      code === "PGRST202" ||
      String(error.message).includes("Could not find the function")
    ) {
      return {
        ok: false,
        error:
          "Saving changes needs a small backend upgrade (the member_apply helper). Contact the station owner to update the app.",
      };
    }
    return { ok: false, error: error.message || "Unable to save your edit." };
  }
  const res = (data ?? {}) as {
    ok?: boolean;
    inboxCount?: number;
    error?: string;
  };
  if (res.ok !== true) {
    return { ok: false, error: res.error || "Unable to save your edit." };
  }
  return { ok: true, inboxCount: res.inboxCount };
}

/**
 * Owner: merge the member-edits inbox rows for a station into an object of
 * tab -> MemberEditEntry[] so the owner's app can fold them into the canonical
 * keys (called by the Team Manager "Refresh snapshot" / publish flow).
 */
export async function getMemberEdits(
  ownerId: string,
  stationId: string,
): Promise<Record<string, MemberEditEntry[]>> {
  const client = getSupabaseClient();
  const out: Record<string, MemberEditEntry[]> = {};
  try {
    const { data, error } = await client
      .from("app_kv")
      .select("id, data")
      .eq("owner_id", ownerId)
      .eq("station_id", stationId)
      .like("id", "member_edits_%");
    if (error) return out;
    if (!Array.isArray(data)) return out;
    for (const row of data) {
      const key = row.id as string;
      const match = key.match(/^member_edits_([^_]+)__/);
      if (!match) continue;
      const tab = match[1];
      const arr = Array.isArray(row.data)
        ? (row.data as MemberEditEntry[])
        : [];
      out[tab] = arr;
    }
  } catch (e) {
    console.warn("[access-codes] getMemberEdits failed:", e);
  }
  return out;
}

/** Owner: clear the member-edits inbox for a tab (after merging). */
export async function clearMemberEditsTab(
  tab: string,
  ownerId: string,
  stationId: string,
): Promise<void> {
  const client = getSupabaseClient();
  try {
    await client
      .from("app_kv")
      .delete()
      .eq("id", memberEditsKey(tab, ownerId, stationId));
    await cloudStorageService.delete(
      memberEditsKey(tab, ownerId, stationId),
      stationId,
    );
  } catch (e) {
    console.warn("[access-codes] clearMemberEditsTab failed:", e);
  }
}

/**
 * Attempt to log in with a username + password. On success, returns a session
 * and records the access. The `stationOwnerId` is needed to know whose cloud
 * data to load (the member accesses the OWNER's data, not their own).
 *
 * The member has NO Supabase session, so this calls the SECURITY DEFINER RPC
 * `verify_access_code` (callable by anon) which validates the credentials
 * across the RLS boundary. The password hash is NEVER returned.
 *
 * NOTE: because cloudStorageService scopes data by owner_id (RLS), a member
 * logging in via access code CANNOT read the owner's data through the normal
 * RLS path. The server then
 * gives out the figures; see `fetchMemberData`.
 */
export async function loginWithAccessCode(
  username: string,
  password: string,
  stationOwnerId: string,
  stationId: string,
): Promise<StationAccessSession> {
  // Strip a leading "supabase_" prefix that some access links include on the
  // owner id — the stored owner_id is a bare UUID.
  const cleanOwnerId = stationOwnerId.replace(/^supabase_/, "").trim();

  const client = getSupabaseClient();
  const { data, error } = await client.rpc("verify_access_code", {
    p_station_id: stationId,
    p_username: username,
    p_password: password,
  });
  if (error) {
    throw new Error(error.message || "Login failed.");
  }
  if (!data) {
    throw new Error(
      "Invalid username or password, or access has been disabled.",
    );
  }
  const result = data as {
    accessCodeId?: string;
    memberName?: string;
    memberRole?: string;
    allowedTabs?: string[];
    readOnly?: boolean;
    accessMode?: unknown;
    scopeTabs?: unknown;
    scopeCapabilities?: unknown;
    stationId?: string;
    locked?: boolean;
    retryAfter?: string;
  };
  // Brute-force lockout: the RPC returns {locked:true, retryAfter:<iso>}
  // instead of null so the user gets a clear "try again later" message and
  // the owner can see the locked state in the Team Manager UI.
  if (result.locked) {
    const mins = result.retryAfter
      ? Math.max(
          1,
          Math.ceil(
            (new Date(result.retryAfter).getTime() - Date.now()) / 60000,
          ),
        )
      : 15;
    throw new Error(
      `Too many failed attempts. This account is locked for ${mins} minute${
        mins === 1 ? "" : "s"
      }. Please try again later or contact the station owner.`,
    );
  }
  if (!result.accessCodeId) {
    throw new Error(
      "Invalid username or password, or access has been disabled.",
    );
  }
  const mode = resolveMemberSessionMode(result);
  const session: StationAccessSession = {
    accessCodeId: result.accessCodeId,
    memberName: result.memberName,
    memberRole: result.memberRole,
    allowedTabs: Array.isArray(result.allowedTabs) ? result.allowedTabs : [],
    readOnly: modeToReadOnly(mode),
    accessMode: mode,
    scopeTabs: Array.isArray(result.scopeTabs)
      ? (result.scopeTabs as string[])
      : [],
    scopeCapabilities: normalizeAccessCapabilities(result.scopeCapabilities),
    stationId: result.stationId || stationId,
    stationOwnerId: cleanOwnerId,
    loginTime: Date.now(),
    method: "code",
  };
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export function getAccessSession(): StationAccessSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StationAccessSession;
  } catch {
    return null;
  }
}

export function saveAccessSession(session: StationAccessSession): void {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function clearAccessSession(): void {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

// ---------------------------------------------------------------------------
// Station lookup — lets a member find their station by code or name WITHOUT
// knowing the owner UUID + station UUID. Powers the "Station Member" login
// mode on the main AuthLogin page.
//
// Calls the `lookup_station(p_query text)` SECURITY DEFINER RPC (migration
// 026), which an UNAUTHENTICATED member can invoke. Returns up to 10 matches
// ranked by exact-code > exact-name > partial. Only stationId/ownerId/
// stationName/code are returned (no PII).
//
// GRACEFUL DEGRADATION: if the RPC doesn't exist yet (migration 026 not
// applied), the RPC call returns a PostgREST error (PGRST202 / 404). In
// that case we return an empty array and the UI falls back to the manual
// ownerId + stationId entry flow.
// ---------------------------------------------------------------------------

export interface StationLookupResult {
  stationId: string;
  ownerId: string;
  stationName: string;
  code?: string;
}

/**
 * Primary path: the `/api/station-lookup` endpoint, which reads `stations`
 * with the service role and returns only stationId/ownerId/stationName/code.
 * This is preferred over the `lookup_station` RPC because the RPC selects a
 * non-existent column (`station_name`; the real column is `name`), so it always
 * failed and the UI reported "No stations found by search."
 */
async function lookupStationViaApi(
  query: string,
): Promise<StationLookupResult[] | null> {
  try {
    const res = await fetch(
      `/api/station-lookup?q=${encodeURIComponent(query)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok) return null; // fall through to the RPC
    const body = await res.json();
    if (!body || body.success === false) return null;
    return Array.isArray(body.results)
      ? (body.results as StationLookupResult[])
      : [];
  } catch {
    return null;
  }
}

export async function lookupStation(
  query: string,
): Promise<StationLookupResult[]> {
  const q = query.trim();
  if (!q) return [];

  // 1. Server-side lookup (works regardless of the DB function's state).
  const viaApi = await lookupStationViaApi(q);
  if (viaApi !== null) return viaApi;

  // 2. Fallback: the lookup_station RPC (only useful once its column
  //    reference is corrected).
  try {
    const client = getSupabaseClient();
    const { data, error } = await client.rpc("lookup_station", {
      p_query: q,
    });
    if (error) {
      // PGRST202 = function not found (migration 026 not applied yet).
      // Return empty so the UI falls back to manual entry.
      console.warn("[station-lookup] RPC unavailable:", error.message);
      return [];
    }
    if (!Array.isArray(data)) return [];
    return data as StationLookupResult[];
  } catch (e) {
    console.warn("[station-lookup] failed:", e);
    return [];
  }
}

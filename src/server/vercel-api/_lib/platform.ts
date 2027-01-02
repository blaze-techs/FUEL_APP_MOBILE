/** Records of the whole app. Only the server touches them. */
import {
  cleanPlatform,
  type PlatformSettings,
} from "../../../react-app/lib/plans.js";
import { supabaseAdmin } from "./supabase-admin.js";

export interface PlatformRow<T = any> {
  id: string;
  kind: string;
  station_id: string | null;
  status: string | null;
  data: T;
  created_at?: string;
  updated_at?: string;
}

export const fail = (message: string, status: number) =>
  Object.assign(new Error(message), { status });

export function db() {
  if (!supabaseAdmin) throw fail("Server unavailable", 503);
  return supabaseAdmin;
}

export async function getRecord<T = any>(
  id: string,
): Promise<PlatformRow<T> | null> {
  const { data, error } = await db()
    .from("platform_records")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw fail(error.message, 500);
  return (data as PlatformRow<T>) || null;
}

export async function putRecord(
  row: Omit<PlatformRow, "station_id" | "status"> & {
    station_id?: string | null;
    status?: string | null;
  },
  by?: string,
): Promise<void> {
  const { error } = await db()
    .from("platform_records")
    .upsert(
      {
        ...row,
        updated_at: new Date().toISOString(),
        updated_by: by || null,
      },
      { onConflict: "id" },
    );
  if (error) throw fail(error.message, 500);
}

export async function listRecords<T = any>(
  kind: string,
  opts: { station?: string; limit?: number } = {},
): Promise<PlatformRow<T>[]> {
  let q = db().from("platform_records").select("*").eq("kind", kind);
  if (opts.station) q = q.eq("station_id", opts.station);
  const { data, error } = await q
    .order("created_at", { ascending: false })
    .limit(opts.limit || 500);
  if (error) throw fail(error.message, 500);
  return (data as PlatformRow<T>[]) || [];
}

export async function settings(): Promise<PlatformSettings> {
  return cleanPlatform((await getRecord("settings"))?.data);
}

/** Remembers when a job ran and how it went, for the founder's health page. */
export async function logJob(
  name: string,
  ok: boolean,
  detail: string,
  by = "schedule",
): Promise<void> {
  await putRecord({
    id: `job:${name}`,
    kind: "job",
    status: ok ? "ok" : "failed",
    data: { at: new Date().toISOString(), detail: detail.slice(0, 300), by },
  }).catch(() => {
    /* a job must not fail because its note could not be written */
  });
}

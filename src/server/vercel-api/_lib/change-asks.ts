/**
 * Requests from the pages outside the main app. They are kept beside the
 * books, one row each, and change nothing: the main app shows them, and only
 * what is approved there in time is written down.
 */
import crypto from "node:crypto";
import {
  checkChange,
  kindsFor,
  statusOf,
  waitMinutes,
  type ChangeRequest,
} from "../../../react-app/lib/change-kinds.js";
import { decodeStored } from "./station-snapshot-for-grant.js";

const MOST_WAITING = 10;

export async function saveAsk(
  who: {
    ownerId: string;
    stationId: string;
    by: string;
    name: string;
    from: ChangeRequest["from"];
    about?: ChangeRequest["about"];
    /** Sections this person has. */
    tabs: string[];
    /** Money that really came in waits longer than a wish. */
    minutes?: number;
  },
  kind: unknown,
  data: unknown,
  url: string,
  key: string,
): Promise<{ request: ChangeRequest } | { error: string; code: number }> {
  const ok = checkChange(kind, data);
  if ("error" in ok) return { error: ok.error, code: 400 };
  if (!kindsFor(who.tabs).includes(ok.kind))
    return { error: "This section is not open to you.", code: 403 };
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const scope = `owner_id=eq.${encodeURIComponent(who.ownerId)}&station_id=eq.${encodeURIComponent(who.stationId)}`;
  const read = async (path: string) => {
    const r = await fetch(`${url}/rest/v1/app_kv?select=id,data&${path}`, {
      headers,
    });
    if (!r.ok) throw new Error(`database answered ${r.status}`);
    return ((await r.json()) as Array<{ id: string; data: unknown }>).map(
      (x) => ({ id: x.id, data: decodeStored(x.data) }),
    );
  };
  const [rows, settings] = await Promise.all([
    read(`${scope}&id=like.change_request_*&order=updated_at.desc&limit=200`),
    read(
      `id=eq.${encodeURIComponent(`change_settings__${who.ownerId}__${who.stationId}`)}&limit=1`,
    ),
  ]);
  const waiting = rows.filter((r) => {
    const q = r.data as ChangeRequest | null;
    return q?.by === who.by && statusOf(q) === "waiting";
  });
  if (waiting.length >= MOST_WAITING)
    return {
      error: "You have 10 requests waiting. Wait for an answer first.",
      code: 429,
    };
  const now = Date.now();
  const request: ChangeRequest = {
    id: crypto.randomBytes(9).toString("hex"),
    kind: ok.kind,
    data: ok.data,
    name: who.name.slice(0, 120),
    from: who.from,
    by: who.by,
    ...(who.about && { about: who.about }),
    at: new Date(now).toISOString(),
    until: new Date(
      now + Math.max(waitMinutes(settings[0]?.data), who.minutes || 0) * 60_000,
    ).toISOString(),
    status: "waiting",
  };
  const res = await fetch(`${url}/rest/v1/app_kv`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      id: `change_request_${request.id}__${who.ownerId}__${who.stationId}`,
      owner_id: who.ownerId,
      station_id: who.stationId,
      collection: "fuel_data",
      data: request,
      updated_at: request.at,
    }),
  });
  if (!res.ok) throw new Error(`database answered ${res.status}`);
  return { request };
}

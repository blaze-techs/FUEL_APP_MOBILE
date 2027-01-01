/**
 * POST /api/customer-upload: what a credit customer sends from their page.
 *
 *   start   the details and the file's size; answers with a place to put it
 *   finish  the file is there: it becomes a row the station sees
 *   tell    a payment without a paper
 *   list    what this page sent before, and what the station did with it
 *
 * The page's token is the only key. Files go to the station's private files,
 * where only the owner's login can read them, and nothing here ever answers
 * with a file or with another customer's rows. One row for each paper, so two
 * that arrive together cannot overwrite each other.
 */
import type { IncomingMessage, ServerResponse } from "http";
import crypto from "node:crypto";
import {
  bodyJson,
  decode,
  json,
  safeName,
  type ApiResponse,
} from "./customer-mini-site.js";
import { supabaseAdmin } from "./_lib/supabase-admin.js";

const BUCKET = "fuelpro-files";
const PAGE = "customer_portal_";
const ROW = "customer_upload_";
export const MAX_BYTES = 15 * 1024 * 1024;
/** Papers of one page in one day, and altogether. */
const A_DAY = 20;
const ALTOGETHER = 200;
const TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const KINDS = new Set(["payment", "order", "other"]);

const calls = new Map<string, { n: number; until: number }>();
function tooMany(ip: string): boolean {
  const now = Date.now();
  if (calls.size > 5000) calls.clear();
  const c = calls.get(ip);
  if (!c || now > c.until) {
    calls.set(ip, { n: 1, until: now + 60_000 });
    return false;
  }
  return ++c.n > 40;
}

interface Page {
  token: string;
  accountId: string;
  customerName: string;
  ownerId: string;
  stationId: string | null;
}
interface Row {
  id: string;
  token: string;
  at: string;
  [key: string]: unknown;
}

async function pageOf(token: string): Promise<Page | null> {
  if (!/^[A-Za-z0-9]{10,16}$/.test(token)) return null;
  const { data, error } = await supabaseAdmin!
    .from("app_kv")
    .select("id,data,owner_id,station_id")
    .like("id", `${PAGE}${token}__%`)
    .limit(5);
  if (error) throw error;
  for (const row of data || []) {
    const doc = decode(row.data) as Record<string, string> | null;
    // `_` in the search also fits other letters: the page itself decides.
    if (doc?.token !== token || !row.owner_id) continue;
    if (doc.expiresAt && Date.parse(doc.expiresAt) < Date.now()) return null;
    return {
      token,
      accountId: String(doc.accountId || ""),
      customerName: String(doc.customerName || ""),
      ownerId: String(row.owner_id),
      stationId: row.station_id ? String(row.station_id) : null,
    };
  }
  return null;
}

async function rowsOf(page: Page): Promise<Row[]> {
  const { data, error } = await supabaseAdmin!
    .from("app_kv")
    .select("data")
    .eq("owner_id", page.ownerId)
    .like("id", `${ROW}${page.token}-%`)
    .limit(ALTOGETHER + 1);
  if (error) throw error;
  return (data || [])
    .map((r) => decode(r.data) as Row | null)
    .filter((r): r is Row => r?.token === page.token)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

const words = (v: unknown, most: number) =>
  String(v ?? "")
    .replace(/\p{Cc}+/gu, " ")
    .trim()
    .slice(0, most);

/** What the customer says about it, kept short and plain. */
export function detailsOf(body: Record<string, unknown>) {
  const amount = Number(body.amount);
  const kind = String(body.kind || "other");
  return {
    kind: KINDS.has(kind) ? kind : "other",
    amount:
      Number.isFinite(amount) && amount > 0 && amount < 1e9
        ? Math.round(amount * 100) / 100
        : 0,
    code: words(body.code, 30)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, ""),
    note: words(body.note, 300),
  };
}

async function keep(page: Page, id: string, more: Record<string, unknown>) {
  const key = `${ROW}${page.token}-${id}`;
  const { error } = await supabaseAdmin!.from("app_kv").insert({
    id: [key, page.ownerId, page.stationId].filter(Boolean).join("__"),
    collection: "fuel_data",
    owner_id: page.ownerId,
    station_id: page.stationId,
    data: {
      id,
      token: page.token,
      accountId: page.accountId,
      customerName: page.customerName,
      at: new Date().toISOString(),
      status: "new",
      ...more,
    },
    updated_at: new Date().toISOString(),
  });
  // The same paper again, after a lost answer: it is there already.
  if (error && !/duplicate|23505/i.test(`${error.code} ${error.message}`))
    throw new Error(error.message);
}

export default async function handler(
  req: IncomingMessage,
  raw: ServerResponse,
): Promise<void> {
  const res = raw as ApiResponse;
  res.status = (code) => {
    raw.statusCode = code;
    return res;
  };
  const no = (code: number, reason: string) =>
    json(res, code, { success: false, reason });
  if (req.method !== "POST") return no(405, "method_not_allowed");
  const ip =
    String(req.headers["x-forwarded-for"] || "")
      .split(",")[0]
      .trim() || "unknown";
  if (tooMany(ip)) return no(429, "rate_limited");
  if (!supabaseAdmin) return no(503, "unavailable");

  try {
    const body = await bodyJson(req);
    const page = await pageOf(String(body.token || ""));
    if (!page) return no(404, "not_found");
    const action = String(body.action || "");
    const before = await rowsOf(page);

    if (action === "list")
      return json(res, 200, {
        success: true,
        sent: before.slice(0, 50).map((r) => ({
          id: r.id,
          at: r.at,
          kind: r.kind,
          name: r.name,
          amount: r.amount,
          code: r.code,
          status: r.status,
          answer: r.answer,
        })),
      });

    const day = new Date(Date.now() - 86_400_000).toISOString();
    if (
      before.length >= ALTOGETHER ||
      before.filter((r) => String(r.at) > day).length >= A_DAY
    )
      return no(429, "too_many_files");
    const details = detailsOf(body);

    if (action === "tell") {
      if (!details.amount) return no(400, "amount_missing");
      await keep(page, crypto.randomUUID(), details);
      return json(res, 200, { success: true });
    }

    const name = safeName(String(body.name || ""));
    const type = String(body.type || "");
    const size = Number(body.size);
    if (action === "start") {
      if (!TYPES.has(type)) return no(400, "wrong_type");
      if (!(size > 0)) return no(400, "empty");
      if (size > MAX_BYTES) return no(413, "too_big");
      const id = crypto.randomUUID();
      const path = `customer-uploads/${page.ownerId}/${id}-${name}`;
      const { data, error } = await supabaseAdmin.storage
        .from(BUCKET)
        .createSignedUploadUrl(path, { upsert: false });
      if (error || !data?.token) return no(502, "unavailable");
      return json(res, 200, { success: true, id, path, upload: data.token });
    }

    if (action === "finish") {
      const id = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/.test(id)) return no(400, "invalid");
      const folder = `customer-uploads/${page.ownerId}`;
      // Size and kind as they were stored, not as the page says.
      const { data: found } = await supabaseAdmin.storage
        .from(BUCKET)
        .list(folder, { search: id, limit: 1 });
      const file = found?.find((f) => f.name === `${id}-${name}`);
      if (!file) return no(422, "upload_not_found");
      const real = Number(file.metadata?.size) || 0;
      const mime = String(file.metadata?.mimetype || type);
      if (real > MAX_BYTES || !TYPES.has(mime)) {
        await supabaseAdmin.storage
          .from(BUCKET)
          .remove([`${folder}/${file.name}`]);
        return no(400, "wrong_type");
      }
      await keep(page, id, {
        ...details,
        name,
        path: `${folder}/${file.name}`,
        size: real,
        type: mime,
      });
      return json(res, 200, { success: true });
    }
    return no(400, "unsupported_action");
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status) return no(status, "invalid");
    console.error("[customer-upload]", e);
    return no(500, "error");
  }
}

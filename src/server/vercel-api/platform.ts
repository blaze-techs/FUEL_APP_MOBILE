/**
 * /api/platform, open to everybody.
 *   GET   what the founder set that every screen needs: notices, maintenance,
 *         pages that are switched off.
 *   POST  {action:"error"}    an error of the app, for the founder's list
 *         {action:"sign-in"}  sign in with a founder sign-in name
 */
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { activeNotices } from "../../react-app/lib/plans.js";
import { errorResponse, json } from "./_lib/authz.js";
import { db, fail, getRecord, putRecord, settings } from "./_lib/platform.js";

const hits = new Map<string, { n: number; until: number }>();
function slow(request: Request, what: string, most: number) {
  const ip = (request.headers.get("x-forwarded-for") || "?").split(",")[0];
  const key = `${what}|${ip}`;
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.until < now) {
    if (hits.size > 5000) hits.clear();
    hits.set(key, { n: 1, until: now + 60_000 });
    return;
  }
  if (++h.n > most) throw fail("Too many tries. Wait a minute.", 429);
}

export async function GET(): Promise<Response> {
  try {
    const s = await settings();
    return json(
      {
        success: true,
        notices: activeNotices(s),
        maintenance: s.maintenance.on ? s.maintenance : null,
        hidden: s.hidden,
      },
      200,
      { "cache-control": "public, max-age=30, s-maxage=60" },
    );
  } catch (e) {
    return errorResponse(e);
  }
}

const MOST_ERRORS = 300;

async function keepError(body: Record<string, unknown>) {
  const cut = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  // Addresses can carry a token; numbers and mails can be somebody's.
  const clean = (v: string) =>
    v
      .replace(/https?:\/\/[^\s)]+/g, (u) => u.split(/[?#]/)[0])
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "(email)")
      .replace(/\+?\d{9,}/g, "(number)")
      .replace(/eyJ[\w.-]+/g, "(token)");
  const message = clean(cut(body.message, 400));
  if (!message) throw fail("message required", 400);
  const stack = clean(cut(body.stack, 1500));
  const page = clean(cut(body.page, 120)).split("?")[0];
  const id = `err:${createHash("sha256")
    .update(message + stack.split("\n").slice(0, 3).join())
    .digest("hex")
    .slice(0, 24)}`;
  const old = await getRecord(id);
  if (!old) {
    const { count } = await db()
      .from("platform_records")
      .select("id", { count: "exact", head: true })
      .eq("kind", "error");
    if ((count || 0) >= MOST_ERRORS) return;
  }
  await putRecord({
    id,
    kind: "error",
    status: "open",
    data: {
      message,
      stack,
      page,
      version: cut(body.version, 60),
      device: cut(body.device, 160),
      count: (Number(old?.data?.count) || 0) + 1,
      first: old?.data?.first || new Date().toISOString(),
      last: new Date().toISOString(),
    },
  });
}

/** The name stays a name: which email it belongs to is never told. */
async function signIn(body: Record<string, unknown>) {
  const name = String(body.name || "").trim();
  const password = String(body.password || "");
  const wrong = fail("The name or the password is not right.", 401);
  if (!/^[\w .-]{2,60}$/.test(name) || !password) throw wrong;
  const { data } = await db()
    .from("founder_credentials")
    .select("username,auth_email")
    .eq("is_active", true)
    .limit(100);
  const row = (data || []).find(
    (r: any) => String(r.username).toLowerCase() === name.toLowerCase(),
  );
  if (!row) throw wrong;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key =
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  // A client of its own: signing in on the shared one would change its rights.
  const own = createClient(
    url || "https://ojjscjwatikixlpshmub.supabase.co",
    key,
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  const r = await own.auth.signInWithPassword({
    email: String(row.auth_email),
    password,
  });
  if (r.error || !r.data.session) throw wrong;
  return {
    access_token: r.data.session.access_token,
    refresh_token: r.data.session.refresh_token,
  };
}

export async function POST(request: Request): Promise<Response> {
  try {
    const raw = await request.text();
    if (raw.length > 8000) throw fail("Too long", 413);
    const body = JSON.parse(raw || "{}") as Record<string, unknown>;
    if (body.action === "error") {
      slow(request, "error", 20);
      await keepError(body);
      return json({ success: true });
    }
    if (body.action === "sign-in") {
      slow(request, "sign-in", 8);
      return json({ success: true, session: await signIn(body) });
    }
    throw fail("Unknown action", 400);
  } catch (e) {
    return errorResponse(e);
  }
}

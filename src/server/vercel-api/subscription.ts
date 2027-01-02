/**
 * POST /api/subscription: the plan of a station, for its owner and managers.
 * Actions: status, quote, pay, check.
 */
import type { IncomingMessage, ServerResponse } from "http";
import { authenticate } from "./_lib/authz.js";
import {
  openWays,
  paymentsOf,
  planOf,
  quote,
  settle,
  start,
} from "./_lib/billing.js";
import { getRecord, settings } from "./_lib/platform.js";
import { moneyOf, PAY_WAYS } from "../../react-app/lib/plans.js";
import { payKeys } from "./_lib/pay-ways.js";
import { supabaseAdmin } from "./_lib/supabase-admin.js";

const ORIGINS = new Set([
  "https://fuel-app-mobile.vercel.app",
  "https://fuel-app-mobile.pages.dev",
]);
function cors(req: IncomingMessage, res: ServerResponse) {
  const origin = String(req.headers.origin || "");
  if (ORIGINS.has(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}
async function readBody(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 256000) req.destroy();
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(data || "{}");
        resolve(v && typeof v === "object" && !Array.isArray(v) ? v : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}
function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** Lets the owner and managers in, and says whose station it is. */
async function authorizeStation(
  stationId: string,
  userId: string,
): Promise<string> {
  if (!stationId)
    throw Object.assign(new Error("stationId is required"), { status: 400 });
  if (!supabaseAdmin)
    throw Object.assign(new Error("Server unavailable"), { status: 500 });
  const { data: station, error } = await supabaseAdmin
    .from("stations")
    .select("owner_id")
    .eq("id", stationId)
    .maybeSingle();
  if (error) throw Object.assign(new Error(error.message), { status: 500 });
  const ownerId = String(station?.owner_id || "");
  if (!ownerId)
    throw Object.assign(new Error("Station not found"), { status: 404 });
  if (ownerId === userId) return ownerId;
  const { data: assignment } = await supabaseAdmin
    .from("station_role_assignments")
    .select("role")
    .eq("station_id", stationId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (assignment?.role === "owner" || assignment?.role === "manager")
    return ownerId;
  throw Object.assign(
    new Error("Only the station owner or manager can manage billing"),
    { status: 403 },
  );
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  cors(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    send(res, 405, { success: false, error: "POST required" });
    return;
  }
  try {
    const authReq = new Request("https://fuelpro.local/api/subscription", {
      method: "POST",
      headers: { Authorization: String(req.headers.authorization || "") },
    });
    const ctx = await authenticate(authReq);
    const body = await readBody(req);
    const action = String(body.action || "");
    const stationId = String(body.stationId || "");
    // The plan belongs to the station: a manager's payment must not end up in
    // a record of the manager's own.
    const ownerId = await authorizeStation(stationId, ctx.userId);
    const s = await settings();
    const way = PAY_WAYS.find((w) => w === body.way);
    const planId = String(body.planId || "");
    const period = body.billingPeriod === "yearly" ? "yearly" : "monthly";

    if (action === "status") {
      await planOf(stationId, ownerId, s);
      let rows = await paymentsOf(stationId);
      // Paid, and the page closed before it came back: look again by itself.
      const open = rows.filter(
        (p) =>
          p.status === "pending" &&
          Date.now() - Date.parse(p.data.date) < 3 * 864e5,
      );
      if (open.length) {
        for (const p of open.slice(0, 3))
          await settle(p, s, ownerId).catch(() => undefined);
        rows = await paymentsOf(stationId);
      }
      const open_ = openWays(s, (await payKeys()).keys);
      const page = (w: "card" | "flutterwave" | "stripe" | "paypal") =>
        open_[w] && !!ctx.email && { currency: moneyOf(w, s) };
      return send(res, 200, {
        success: true,
        subscription: await planOf(stationId, ownerId, s),
        payments: rows.map((p) => ({
          id: p.id,
          reference: p.id,
          status: p.status,
          gateway: p.data.gateway,
          amount: p.data.amount,
          currency: p.data.currency,
          date: p.data.date,
          planId: p.data.planId,
          billingPeriod: p.data.billingPeriod,
          code: p.data.code,
          coupon: p.data.coupon,
          note: p.data.note,
        })),
        plans: s.plans.filter((p) => p.on),
        ways: {
          card: page("card"),
          flutterwave: page("flutterwave"),
          stripe: page("stripe"),
          paypal: page("paypal"),
          mpesa: open_.mpesa,
          manual: open_.manual && s.ways.manual,
        },
      });
    }
    if (action === "quote" && way)
      return send(res, 200, {
        success: true,
        ...(await quote(s, way, planId, period, String(body.coupon || ""))),
      });
    if (action === "pay" && way) {
      // Back to the site where the person is signed in.
      const origin = String(body.returnTo || req.headers.origin || "");
      return send(res, 200, {
        success: true,
        ...(await start(s, way, {
          stationId,
          userId: ctx.userId,
          email: ctx.email || "",
          planId,
          period,
          coupon: String(body.coupon || ""),
          phone: String(body.phone || ""),
          code: String(body.code || ""),
          callback: ORIGINS.has(origin)
            ? `${origin}/`
            : process.env.PAYSTACK_CALLBACK_URL ||
              "https://fuel-app-mobile.vercel.app/",
        })),
      });
    }
    if (action === "check") {
      await planOf(stationId, ownerId, s);
      const row = await getRecord(String(body.reference || ""));
      if (!row || row.kind !== "payment" || row.station_id !== stationId)
        throw Object.assign(
          new Error("Unknown billing reference for this station/account"),
          { status: 404 },
        );
      const r = await settle(row, s, ownerId);
      return send(res, 200, { success: true, ...r });
    }
    throw Object.assign(new Error("Unknown subscription action"), {
      status: 400,
    });
  } catch (e) {
    const x: any = e;
    return send(res, Number(x?.status) || 500, {
      success: false,
      error: x?.message || "Subscription request failed",
    });
  }
}

/**
 * POST /api/founder {action, ...}: everything the Founder Console shows and
 * does. Each call checks on the server that the person is a founder, and that
 * the second step was done when they have one. What changes something is written
 * in the audit list.
 */
import { gzipSync } from "node:zlib";
import { dayIn, salesFigures } from "../../react-app/lib/branch-figures.js";
import {
  cleanPlatform,
  type PlatformSettings,
} from "../../react-app/lib/plans.js";
import { errorResponse, json } from "./_lib/authz.js";
import {
  applyPayment,
  openWays,
  planOf,
  settle,
  settleOpen,
  type PlanPayment,
} from "./_lib/billing.js";
import { mpesaStkPush, mpesaStkQuery } from "./_lib/integrations-core.js";
import { normalizeKenyanPhone } from "./_lib/mpesa.js";
import {
  cleanKeys,
  darajaOf,
  isProvider,
  payKeys,
  PROVIDERS,
  tryKeys,
  type Provider,
} from "./_lib/pay-ways.js";
import { dropSecret, saveSecret } from "./_lib/vault.js";
import { currentEpraTable } from "./_lib/epra-live.js";
import { refreshTopLocations } from "./_lib/fuel-engine.js";
import {
  db,
  fail,
  getRecord,
  listRecords,
  logJob,
  putRecord,
  settings,
  type PlatformRow,
} from "./_lib/platform.js";
import {
  decodeStored,
  readStationRows,
} from "./_lib/station-snapshot-for-grant.js";

interface Me {
  id: string;
  email: string;
  role: "founder" | "admin";
  /** The person has a second step. */
  second: boolean;
  /** When its code was last entered in this session, in milliseconds. */
  codeAt: number;
  session: string;
}
type Body = Record<string, any>;

/** What the sign-in service wrote in a token it has just confirmed. */
function claimsOf(token: string): Record<string, any> {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  } catch {
    return {};
  }
}

const SITES = new Set([
  "https://fuel-app-mobile.pages.dev",
  "https://fuel-app-mobile.vercel.app",
]);
const QUIET = 15 * 60_000;
const where = (request: Request) => ({
  ip: (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for") ||
    ""
  )
    .split(",")[0]
    .trim()
    .slice(0, 60),
  device: (request.headers.get("user-agent") || "").slice(0, 200),
});

/** Somebody who is signed in but no founder. Remembered, and slowed down. */
async function turnAway(
  user: { id: string; email?: string },
  request: Request,
): Promise<never> {
  const id = `denied:${user.id}`;
  const now = Date.now();
  const old = (await getRecord<any>(id))?.data;
  const again = old && now - Date.parse(old.last) < QUIET;
  if (again && old.recent >= 10)
    throw fail("Too many tries. Wait a quarter of an hour.", 429);
  await putRecord({
    id,
    kind: "denied",
    data: {
      email: user.email || "",
      total: (old?.total || 0) + 1,
      recent: again ? old.recent + 1 : 1,
      first: old?.first || new Date(now).toISOString(),
      last: new Date(now).toISOString(),
      ...where(request),
    },
  });
  throw fail("This account does not have Founder access.", 403);
}

/** One device that has the console open. It can be thrown out. */
async function visit(me: Me, request: Request) {
  const id = `visit:${me.session}`;
  const old = (await getRecord<any>(id))?.data;
  if (old?.ended)
    throw fail("This sign-in was ended by a founder. Sign in again.", 401);
  const now = new Date();
  if (old && now.getTime() - Date.parse(old.last) < 5 * 60_000) return;
  const at = where(request);
  await putRecord({
    id,
    kind: "visit",
    data: {
      user: me.id,
      email: me.email,
      first: old?.first || now.toISOString(),
      last: now.toISOString(),
      ...at,
    },
  });
  if (!old)
    await audit(
      me,
      "Console opened",
      "sign-in",
      me.session,
      [at.device, at.ip].filter(Boolean).join(", "),
      "warning",
    );
}

async function founderOf(request: Request): Promise<Me> {
  const from = request.headers.get("origin");
  if (from && !SITES.has(from) && !/^http:\/\/localhost(:\d+)?$/.test(from))
    throw fail("This site may not use the console.", 403);
  const token = (request.headers.get("authorization") || "").replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) throw fail("Sign in first.", 401);
  const { data, error } = await db().auth.getUser(token);
  const user = data?.user;
  if (error || !user) throw fail("Sign in again.", 401);
  const { data: row } = await db()
    .from("users")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (row?.role !== "founder" && row?.role !== "admin")
    return await turnAway(user, request);
  // getUser asked the sign-in service, so the token is genuine, with all in it.
  const claims = claimsOf(token);
  const second = (user.factors || []).some((f) => f.status === "verified");
  if (second && claims.aal !== "aal2")
    throw Object.assign(fail("Enter the code of your second step.", 403), {
      needCode: true,
    });
  const codes = (Array.isArray(claims.amr) ? claims.amr : [])
    .filter((m: any) => m?.method === "totp")
    .map((m: any) => Number(m.timestamp) * 1000 || 0);
  const me: Me = {
    id: user.id,
    email: user.email || "",
    role: row.role,
    second,
    codeAt: Math.max(0, ...codes),
    session: String(claims.session_id || user.id),
  };
  await visit(me, request);
  return me;
}

/** What a stolen password, or an open laptop, must never be enough for. */
const GUARDED = new Set([
  "keys-save",
  "keys-remove",
  "mpesa-try",
  "founder-set",
  "name-set",
  "user-block",
  "user-reset",
  "station-export",
  "record-view",
  "visit-end",
]);
const CODE_LASTS = 30 * 60_000;
function guard(me: Me, action: string, b: Body) {
  const money = action === "settings-save" && b.part === "ways";
  if (!GUARDED.has(action) && !money) return;
  if (!me.second)
    throw Object.assign(
      fail(
        "Turn on your second step first, under Founders and sign-in. Without it a stolen password would be enough for this.",
        403,
      ),
      { needSecond: true },
    );
  if (Date.now() - me.codeAt > CODE_LASTS)
    throw Object.assign(
      fail("Enter a new code of your second step for this.", 403),
      { needFresh: true },
    );
}

async function audit(
  me: Me,
  action: string,
  entity: string,
  id: string | null,
  detail: string,
  severity: "info" | "success" | "warning" | "danger" = "info",
) {
  const { error } = await db()
    .from("founder_audit_log")
    .insert({
      actor_id: me.id,
      action,
      entity_type: entity,
      entity_id: id,
      metadata: { detail, severity, by: me.email },
    });
  if (error) console.error("[founder] audit not written:", error.message);
}

async function allUsers() {
  const out: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db().auth.admin.listUsers({
      page,
      perPage: 500,
    });
    if (error) throw fail(error.message, 502);
    out.push(...data.users);
    if (data.users.length < 500) break;
  }
  return out;
}
async function rolesById() {
  const { data, error } = await db().from("users").select("id,role");
  if (error) throw fail(error.message, 500);
  return new Map<string, string>(
    (data || []).map((r: any) => [String(r.id), String(r.role || "user")]),
  );
}
async function allStations() {
  const { data, error } = await db()
    .from("stations")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) throw fail(error.message, 500);
  return (data || []) as any[];
}
/** When something was last saved for each station. */
async function lastSaved() {
  const { data } = await db()
    .from("app_kv")
    .select("station_id,updated_at")
    .order("updated_at", { ascending: false })
    .limit(5000);
  const out = new Map<string, string>();
  for (const r of data || [])
    if (r.station_id && !out.has(r.station_id))
      out.set(r.station_id, String(r.updated_at));
  return out;
}
const blocked = (u: any) =>
  !!u.banned_until && Date.parse(u.banned_until) > Date.now();
const oneUser = (u: any, roles: Map<string, string>, stations: any[]) => ({
  id: u.id,
  email: u.email || "",
  name: String(u.user_metadata?.name || u.user_metadata?.full_name || ""),
  role: roles.get(u.id) || "user",
  createdAt: u.created_at,
  lastSignIn: u.last_sign_in_at || null,
  confirmed: !!u.email_confirmed_at,
  blocked: blocked(u),
  secondStep: (u.factors || []).some((f: any) => f.status === "verified"),
  how: (u.app_metadata?.providers || []).join(", ") || "email",
  stations: stations
    .filter((s) => s.owner_id === u.id)
    .map((s) => ({ id: s.id, name: s.name })),
});

const payment = (p: PlatformRow<PlanPayment>, names: Map<string, string>) => ({
  id: p.id,
  station: names.get(String(p.station_id)) || "A deleted station",
  stationId: p.station_id,
  status: p.status,
  ...p.data,
});
const ENV: Array<[string, string, string[]]> = [
  ["database", "Database and sign-in", ["SUPABASE_SERVICE_ROLE_KEY"]],
  ["photo", "Photo reader (Gemini), on Vercel", ["GEMINI_API_KEY"]],
  ["jobs", "Jobs that run by themselves", ["CRON_SECRET"]],
  ["etims", "KRA eTIMS", ["ETIMS_BASE_URL", "ETIMS_AUTH_TOKEN"]],
];

async function timed<T>(f: () => Promise<T>) {
  const t = Date.now();
  try {
    return { ok: true as const, value: await f(), took: Date.now() - t };
  } catch (e) {
    return {
      ok: false as const,
      took: Date.now() - t,
      why: (e as Error).message,
    };
  }
}
const version = async (site: string) => {
  const r = await fetch(`https://${site}/version.json?t=${Date.now()}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`answered ${r.status}`);
  return (await r.json()) as { version: string; built: string };
};

const ACTIONS: Record<string, (me: Me, b: Body) => Promise<unknown>> = {
  me: async (me) => me,

  overview: async () => {
    const [users, stations, saved, payments, subs, errors, money, odd] =
      await Promise.all([
        allUsers(),
        allStations(),
        lastSaved(),
        listRecords<PlanPayment>("payment", { limit: 1000 }),
        listRecords<any>("subscription", { limit: 5000 }),
        listRecords<any>("error", { limit: 300 }),
        db()
          .from("payment_transactions")
          .select("status,amount,created_at")
          .gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString())
          .limit(5000),
        db()
          .from("anomaly_events")
          .select("id", { count: "exact", head: true })
          .eq("status", "open"),
      ]);
    const since = (d: number) => Date.now() - d * 864e5;
    const after = (v: unknown, d: number) =>
      !!v && Date.parse(String(v)) > since(d);
    const received: Record<string, number> = {};
    for (const p of payments)
      if (p.status === "success" && p.data.gateway !== "founder")
        received[p.data.currency] =
          (received[p.data.currency] || 0) + p.data.amount;
    const days = Array.from({ length: 14 }, (_, i) => {
      const day = dayIn("Africa/Nairobi", new Date(since(13 - i)));
      return {
        day,
        people: users.filter(
          (u) => dayIn("Africa/Nairobi", new Date(u.created_at)) === day,
        ).length,
      };
    });
    const till = (money.data || []) as any[];
    return {
      people: users.length,
      newPeople: users.filter((u) => after(u.created_at, 7)).length,
      activePeople: users.filter((u) => after(u.last_sign_in_at, 7)).length,
      stations: stations.length,
      activeStations: stations.filter((s) => after(saved.get(s.id), 7)).length,
      paying: subs.filter(
        (s) =>
          s.data.subscriptionPaidUntil &&
          Date.parse(s.data.subscriptionPaidUntil) > Date.now(),
      ).length,
      trials: subs.filter(
        (s) => s.data.onTrial && Date.parse(s.data.trialEndsAt) > Date.now(),
      ).length,
      received,
      waiting: payments.filter((p) => p.status === "waiting").length,
      errors: errors.filter((e) => e.status === "open").length,
      mpesa: {
        paid: till.filter((t) => t.status === "confirmed").length,
        amount: till
          .filter((t) => t.status === "confirmed")
          .reduce((n, t) => n + (Number(t.amount) || 0), 0),
        open: till.filter((t) => t.status === "pending").length,
      },
      odd: odd.count || 0,
      days,
    };
  },

  users: async () => {
    const [users, roles, stations] = await Promise.all([
      allUsers(),
      rolesById(),
      allStations(),
    ]);
    return {
      users: users
        .map((u) => oneUser(u, roles, stations))
        .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1)),
    };
  },

  "user-block": async (me, b) => {
    const id = String(b.id);
    if (id === me.id) throw fail("You cannot block yourself.", 400);
    const role = (await rolesById()).get(id);
    if (role === "founder" && me.role !== "founder")
      throw fail("Only a founder can block a founder.", 403);
    const { data, error } = await db().auth.admin.updateUserById(id, {
      ban_duration: b.blocked ? "876000h" : "none",
    });
    if (error) throw fail(error.message, 502);
    await audit(
      me,
      b.blocked ? "Account blocked" : "Account unblocked",
      "user",
      id,
      data.user?.email || id,
      b.blocked ? "danger" : "success",
    );
    return {};
  },

  "user-reset": async (me, b) => {
    const { data, error } = await db().auth.admin.getUserById(String(b.id));
    if (error || !data.user?.email)
      throw fail("No email for this account.", 404);
    const origin =
      b.site === "https://fuel-app-mobile.vercel.app"
        ? b.site
        : "https://fuel-app-mobile.pages.dev";
    const r = await db().auth.resetPasswordForEmail(data.user.email, {
      redirectTo: `${origin}/#/reset-password`,
    });
    if (r.error) throw fail(r.error.message, 502);
    await audit(
      me,
      "Password email sent",
      "user",
      data.user.id,
      data.user.email,
    );
    return {};
  },

  founders: async () => {
    const [roles, users, names] = await Promise.all([
      rolesById(),
      allUsers(),
      db()
        .from("founder_credentials")
        .select("username,auth_email,is_active")
        .order("created_at", { ascending: true }),
    ]);
    return {
      founders: users
        .filter((u) => ["founder", "admin"].includes(roles.get(u.id) || ""))
        .map((u) => oneUser(u, roles, [])),
      names: (names.data || []).map((n: any) => ({
        name: n.username,
        email: n.auth_email,
        on: n.is_active,
      })),
    };
  },

  "founder-set": async (me, b) => {
    if (me.role !== "founder")
      throw fail("Only a founder gives or takes this access.", 403);
    const role = ["founder", "admin", "user"].includes(b.role)
      ? b.role
      : "user";
    const email = String(b.email || "")
      .trim()
      .toLowerCase();
    const user = (await allUsers()).find(
      (u) => (u.email || "").toLowerCase() === email,
    );
    if (!user)
      throw fail(
        "Nobody has an account with this email. Ask them to sign up first.",
        404,
      );
    if (user.id === me.id)
      throw fail("Another founder has to change your access.", 400);
    const { error } = await db()
      .from("users")
      .upsert({ id: user.id, email: user.email, role }, { onConflict: "id" });
    if (error) throw fail(error.message, 500);
    await audit(
      me,
      role === "user" ? "Founder access taken" : `Access given: ${role}`,
      "user",
      user.id,
      email,
      "danger",
    );
    return {};
  },

  "name-set": async (me, b) => {
    const name = String(b.name || "").trim();
    const email = String(b.email || "")
      .trim()
      .toLowerCase();
    if (!/^[\w .-]{2,60}$/.test(name))
      throw fail("A sign-in name has 2 to 60 letters or numbers.", 400);
    if (b.remove) {
      const { error } = await db()
        .from("founder_credentials")
        .delete()
        .eq("username", name);
      if (error) throw fail(error.message, 500);
    } else {
      const roles = await rolesById();
      const user = (await allUsers()).find(
        (u) => (u.email || "").toLowerCase() === email,
      );
      if (!user || !["founder", "admin"].includes(roles.get(user.id) || ""))
        throw fail("This email does not belong to a founder.", 400);
      const { error } = await db().from("founder_credentials").upsert(
        {
          username: name,
          auth_email: email,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "username" },
      );
      if (error) throw fail(error.message, 500);
    }
    await audit(
      me,
      b.remove ? "Sign-in name removed" : "Sign-in name saved",
      "founder",
      name,
      b.remove ? name : `${name} for ${email}`,
      "warning",
    );
    return {};
  },

  stations: async () => {
    const [stations, saved, users, subs] = await Promise.all([
      allStations(),
      lastSaved(),
      allUsers(),
      listRecords<any>("subscription", { limit: 5000 }),
    ]);
    const mail = new Map(users.map((u) => [u.id, u.email || ""]));
    const plan = new Map(subs.map((s) => [s.station_id, s.data]));
    return {
      stations: stations.map((s) => ({
        id: s.id,
        name: s.name || "Without a name",
        code: s.code || "",
        place: s.location || "",
        country: s.country || "",
        currency: s.currency || "",
        owner: mail.get(s.owner_id) || "",
        ownerId: s.owner_id,
        createdAt: s.created_at,
        lastSaved: saved.get(s.id) || null,
        plan: plan.get(s.id) || null,
      })),
    };
  },

  station: async (_me, b) => {
    const s = (await allStations()).find((x) => x.id === b.id);
    if (!s) throw fail("Station not found", 404);
    const set = await settings();
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
    const rows = await readStationRows(
      s.owner_id,
      s.id,
      url,
      process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    );
    const compact = (rows.get("__compact__") || {}) as any;
    const size = (v: unknown) =>
      Array.isArray(v)
        ? v.length
        : v && typeof v === "object"
          ? Object.keys(v).length
          : 0;
    return {
      name: s.name,
      currency: s.currency || "KES",
      plan: await planOf(s.id, s.owner_id, set),
      sales: salesFigures(compact.salesHistory, dayIn(s.timezone)),
      counts: {
        "Shifts saved": size(compact.salesHistory),
        "Till sales": size(rows.get("pos_transactions")),
        "Credit customers": size(rows.get("credit_accounts")),
        Expenses: size(rows.get("expenses_data")),
        Invoices: size(rows.get("invoices_data") || compact.invoices),
        "Kinds of record": rows.size,
      },
      payments: (
        await listRecords<PlanPayment>("payment", { station: s.id, limit: 50 })
      ).map((p) => payment(p, new Map([[s.id, s.name]]))),
    };
  },

  /** A plan given by hand: a gift, a longer trial, cash in an envelope. */
  "plan-give": async (me, b) => {
    const s = (await allStations()).find((x) => x.id === b.id);
    if (!s) throw fail("Station not found", 404);
    const set = await settings();
    const sub = await planOf(s.id, s.owner_id, set);
    const until = String(b.until || "");
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(until) ||
      Date.parse(until) < Date.now() - 864e5
    )
      throw fail("Choose a day from today on.", 400);
    if (!set.plans.some((p) => p.id === b.planId))
      throw fail("Choose a plan.", 400);
    const end = new Date(`${until}T20:59:59Z`).toISOString();
    await putRecord(
      {
        id: `sub:${s.id}`,
        kind: "subscription",
        station_id: s.id,
        data: b.trial
          ? {
              ...sub,
              planId: b.planId,
              onTrial: true,
              trialEndsAt: end,
              subscriptionPaidUntil: null,
            }
          : {
              ...sub,
              planId: b.planId,
              onTrial: false,
              trialEndsAt: null,
              subscriptionPaidUntil: end,
              currentPeriodStartedAt: new Date().toISOString(),
            },
      },
      me.id,
    );
    await audit(
      me,
      b.trial ? "Trial given" : "Plan given",
      "station",
      s.id,
      `${s.name}: ${b.planId} until ${until}${b.note ? `, ${String(b.note).slice(0, 200)}` : ""}`,
      "success",
    );
    return {};
  },

  payments: async () => {
    const [rows, stations] = await Promise.all([
      listRecords<PlanPayment>("payment", { limit: 1000 }),
      allStations(),
    ]);
    const names = new Map(stations.map((s) => [String(s.id), String(s.name)]));
    return { payments: rows.map((p) => payment(p, names)) };
  },

  "payment-answer": async (me, b) => {
    const row = await getRecord<PlanPayment>(String(b.id));
    if (!row || row.kind !== "payment") throw fail("Payment not found", 404);
    const station = (await allStations()).find((s) => s.id === row.station_id);
    if (!station) throw fail("The station was deleted.", 404);
    if (b.answer === "check") {
      const r = await settle(row, await settings(), station.owner_id);
      return r;
    }
    if (row.status !== "waiting" && row.status !== "pending")
      throw fail("This payment was answered already.", 409);
    if (b.answer === "approve") {
      await applyPayment(row, await settings(), station.owner_id, me.id);
    } else {
      await putRecord(
        {
          id: row.id,
          kind: "payment",
          station_id: row.station_id,
          status: "refused",
          data: {
            ...row.data,
            note: String(b.why || "Not found").slice(0, 200),
          },
        },
        me.id,
      );
    }
    await audit(
      me,
      b.answer === "approve" ? "Payment approved" : "Payment refused",
      "payment",
      row.id,
      `${station.name}: ${row.data.currency} ${row.data.amount}, ${row.data.code || row.data.gateway}`,
      b.answer === "approve" ? "success" : "warning",
    );
    return {};
  },

  /** M-PESA requests the stations sent to their customers. */
  "till-payments": async () => {
    const [{ data, error }, stations, odd] = await Promise.all([
      db()
        .from("payment_transactions")
        .select(
          "id,station_id,provider,amount,status,mpesa_receipt,result_description,created_at,confirmed_at,metadata",
        )
        .gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString())
        .order("created_at", { ascending: false })
        .limit(500),
      allStations(),
      db()
        .from("anomaly_events")
        .select(
          "id,station_id,anomaly_type,severity,details,detected_at,status",
        )
        .eq("status", "open")
        .order("detected_at", { ascending: false })
        .limit(100),
    ]);
    if (error) throw fail(error.message, 500);
    const name = new Map(stations.map((s) => [s.id, s.name]));
    return {
      payments: (data || []).map((p: any) => ({
        id: p.id,
        station: name.get(p.station_id) || "",
        provider: p.provider,
        amount: Number(p.amount) || 0,
        status: p.status,
        receipt: p.mpesa_receipt || "",
        why: p.result_description || "",
        at: p.created_at,
        from: p.metadata?.source || "",
      })),
      odd: (odd.data || []).map((o: any) => ({
        id: o.id,
        station: name.get(o.station_id) || "",
        kind: o.anomaly_type,
        severity: o.severity,
        details: o.details,
        at: o.detected_at,
      })),
    };
  },

  "odd-close": async (me, b) => {
    const { error } = await db()
      .from("anomaly_events")
      .update({
        status: "resolved",
        resolved_at: new Date().toISOString(),
        resolved_by: me.id,
      })
      .eq("id", String(b.id));
    if (error) throw fail(error.message, 500);
    await audit(
      me,
      "Odd payment looked at",
      "anomaly",
      String(b.id),
      String(b.note || ""),
    );
    return {};
  },

  settings: async () => {
    const s = await settings();
    const { keys, info } = await payKeys();
    return {
      settings: s,
      open: openWays(s, keys),
      keys: info,
      providers: PROVIDERS,
    };
  },

  "settings-save": async (me, b) => {
    const now = await settings();
    const part = String(b.part) as keyof PlatformSettings;
    if (!(part in now)) throw fail("Unknown setting", 400);
    const next = cleanPlatform({ ...now, [part]: b.value });
    await putRecord({ id: "settings", kind: "settings", data: next }, me.id);
    await audit(
      me,
      `Changed: ${part}`,
      "settings",
      part,
      String(b.what || "").slice(0, 200),
      part === "maintenance" || part === "hidden" ? "warning" : "info",
    );
    return { settings: next, open: openWays(next, (await payKeys()).keys) };
  },

  /** Keys of a payment company. They are tried before they are kept. */
  "keys-save": async (me, b) => {
    if (me.role !== "founder")
      throw fail("Only a founder connects payment methods.", 403);
    if (!isProvider(b.provider)) throw fail("Unknown payment method", 400);
    const p: Provider = b.provider;
    const values = cleanKeys(p, b.values || {});
    const said = await tryKeys(p, values);
    await saveSecret(p, values, me);
    // Connected is meant to be used: offered at once.
    const now = await settings();
    await putRecord(
      {
        id: "settings",
        kind: "settings",
        data: cleanPlatform({
          ...now,
          ways: { ...now.ways, [p]: { ...now.ways[p], on: true } },
        }),
      },
      me.id,
    );
    await audit(
      me,
      `Connected: ${PROVIDERS[p].name}`,
      "payment method",
      p,
      "Keys saved and accepted",
      "danger",
    );
    return { said };
  },

  "keys-remove": async (me, b) => {
    if (me.role !== "founder")
      throw fail("Only a founder removes payment methods.", 403);
    if (!isProvider(b.provider)) throw fail("Unknown payment method", 400);
    if (!(await dropSecret(b.provider)))
      throw fail(
        "These keys are not kept here. They are in the settings of Vercel.",
        400,
      );
    await audit(
      me,
      `Disconnected: ${PROVIDERS[b.provider].name}`,
      "payment method",
      b.provider,
      "",
      "danger",
    );
    return {};
  },

  "keys-check": async (_me, b) => {
    if (!isProvider(b.provider)) throw fail("Unknown payment method", 400);
    const k = (await payKeys()).keys[b.provider];
    if (!k) throw fail("No keys are saved for this.", 400);
    return { said: await tryKeys(b.provider, k) };
  },

  /** KSh 1 from the founder's own phone: the only full test of M-PESA. */
  "mpesa-try": async (me, b) => {
    const creds = darajaOf((await payKeys()).keys.mpesa);
    if (!creds) throw fail("Connect M-PESA first.", 400);
    let phone = "";
    try {
      phone = normalizeKenyanPhone(String(b.phone || ""));
    } catch {
      throw fail("Enter a Kenyan phone number.", 400);
    }
    const r = await mpesaStkPush({
      creds,
      phoneNumber: phone,
      amount: 1,
      accountReference: "FuelPro",
      transactionDesc: "Test",
      callbackUrl: process.env.MPESA_CALLBACK_URL || undefined,
    });
    if (!r.success) throw fail(String(r.error || "M-PESA refused."), 502);
    await audit(me, "M-PESA tested with KSh 1", "payment method", "mpesa", "");
    return { checkout: String(r.checkout_request_id) };
  },
  "mpesa-try-check": async (_me, b) => {
    const creds = darajaOf((await payKeys()).keys.mpesa);
    if (!creds) throw fail("Connect M-PESA first.", 400);
    const r = await mpesaStkQuery({
      creds,
      checkoutRequestId: String(b.checkout || ""),
    });
    return { outcome: r.outcome, why: String(r.result_desc || "") };
  },

  /** Who has the console open, and who tried to. */
  visits: async (me) => {
    const [open, denied] = await Promise.all([
      listRecords<any>("visit", { limit: 100 }),
      listRecords<any>("denied", { limit: 50 }),
    ]);
    const line = (r: PlatformRow<any>) => ({ id: r.id, ...r.data });
    return {
      visits: open
        .map((r) => ({ ...line(r), mine: r.id === `visit:${me.session}` }))
        .sort((a: any, b: any) => (b.last > a.last ? 1 : -1)),
      denied: denied
        .map(line)
        .sort((a: any, b: any) => (b.last > a.last ? 1 : -1)),
    };
  },
  "visit-end": async (me, b) => {
    const row = await getRecord<any>(String(b.id || ""));
    if (!row || row.kind !== "visit") throw fail("Not found", 404);
    if (row.id === `visit:${me.session}`)
      throw fail("This is the device in your hand. Sign out instead.", 400);
    if (me.role !== "founder" && row.data.user !== me.id)
      throw fail("Only a founder ends the sign-in of others.", 403);
    await putRecord(
      { id: row.id, kind: "visit", data: { ...row.data, ended: true } },
      me.id,
    );
    await audit(
      me,
      "Sign-in ended",
      "sign-in",
      row.id,
      row.data.email,
      "danger",
    );
    return {};
  },

  /** What is saved for a station: names and sizes, not what is in it. */
  records: async (_me, b) => {
    const { data, error } = await db()
      .from("app_kv")
      .select("id,updated_at,data")
      .eq("station_id", String(b.id || ""))
      .order("updated_at", { ascending: false })
      .limit(300);
    if (error) throw fail(error.message, 500);
    return {
      rows: (data || []).map((r: any) => ({
        id: r.id,
        name: String(r.id).split("__")[0],
        at: r.updated_at,
        bytes: JSON.stringify(r.data ?? null).length,
      })),
    };
  },
  "record-view": async (me, b) => {
    if (me.role !== "founder")
      throw fail("Only a founder looks into the records of a station.", 403);
    const { data, error } = await db()
      .from("app_kv")
      .select("id,station_id,data,updated_at")
      .eq("id", String(b.id || ""))
      .maybeSingle();
    if (error) throw fail(error.message, 500);
    if (!data?.station_id) throw fail("Not found", 404);
    const text = JSON.stringify(
      withoutSecrets(decodeStored(data.data)),
      null,
      2,
    );
    await audit(
      me,
      "Record looked at",
      "station",
      data.station_id,
      String(data.id).split("__")[0],
      "warning",
    );
    return { text: text.slice(0, 200_000), cut: text.length > 200_000 };
  },

  health: async () => {
    const [database, signIn, files, pages, vercel, epra, jobs, sync, etims] =
      await Promise.all([
        timed(async () => {
          const { error, count } = await db()
            .from("app_kv")
            .select("id", { count: "exact", head: true });
          if (error) throw new Error(error.message);
          return count || 0;
        }),
        timed(async () => {
          const { error } = await db().auth.admin.listUsers({
            page: 1,
            perPage: 1,
          });
          if (error) throw new Error(error.message);
        }),
        timed(async () => {
          const { data, error } = await db().storage.listBuckets();
          if (error) throw new Error(error.message);
          return data.map((x) => ({ name: x.name, open: x.public }));
        }),
        timed(() => version("fuel-app-mobile.pages.dev")),
        timed(() => version("fuel-app-mobile.vercel.app")),
        timed(() => currentEpraTable()),
        listRecords<any>("job", { limit: 50 }),
        db()
          .from("sync_outbox")
          .select("id", { count: "exact", head: true })
          .in("status", ["pending", "failed", "conflict"]),
        db()
          .from("etims_documents")
          .select("id", { count: "exact", head: true })
          .in("status", ["pending", "retry", "rejected"]),
      ]);
    return {
      database: {
        ok: database.ok,
        ms: database.took,
        records: database.ok ? database.value : 0,
        why: database.ok ? "" : database.why,
      },
      signIn: {
        ok: signIn.ok,
        ms: signIn.took,
        why: signIn.ok ? "" : signIn.why,
      },
      files: {
        ok: files.ok,
        ms: files.took,
        buckets: files.ok ? files.value : [],
        why: files.ok ? "" : files.why,
      },
      sites: [
        { name: "fuel-app-mobile.pages.dev", ...pages },
        { name: "fuel-app-mobile.vercel.app", ...vercel },
      ].map((x) => ({
        name: x.name,
        ok: x.ok,
        ms: x.took,
        version: x.ok ? x.value.version : "",
        built: x.ok ? x.value.built : "",
        why: x.ok ? "" : x.why,
      })),
      epra:
        epra.ok && epra.value
          ? {
              ok: true,
              from: (epra.value as any).from,
              until: (epra.value as any).until || (epra.value as any).to,
              towns: epra.value.towns.length,
            }
          : {
              ok: false,
              why: epra.ok
                ? "EPRA's table for now could not be read."
                : epra.why,
            },
      keys: ENV.map(([id, label, names]) => ({
        id,
        label,
        // Only whether they are there. A value never leaves the server.
        missing: names.filter(
          (n) => !process.env[n] && !process.env[`VITE_${n}`],
        ),
      })),
      jobs: jobs.map((j) => ({
        name: j.id.slice(4),
        ok: j.status === "ok",
        ...j.data,
      })),
      waiting: { sync: sync.count || 0, etims: etims.count || 0 },
    };
  },

  "job-run": async (me, b) => {
    if (b.name === "payments") {
      const r = await settleOpen(await settings());
      const detail = `${r.looked} looked at, ${r.paid} paid`;
      await logJob("payments", true, detail, me.email);
      await audit(me, "Open payments looked up", "payment", null, detail);
      return { detail };
    }
    if (b.name === "prices") {
      const t = await timed(() => refreshTopLocations(50));
      const detail = t.ok ? `${t.value} places` : t.why;
      await logJob("prices", t.ok, detail, me.email);
      if (!t.ok) throw fail(t.why, 502);
      await audit(me, "Job run: prices", "job", "prices", detail);
      return { detail };
    }
    if (b.name === "etims") {
      const { GET } = await import("./cron/etims-sync.js");
      const r = await GET(
        new Request("https://fuelpro.local/api/cron/etims-sync", {
          headers: { authorization: `Bearer ${process.env.CRON_SECRET || ""}` },
        }),
      );
      const text = await r.text();
      if (!r.ok) throw fail(text.slice(0, 200) || `answered ${r.status}`, 502);
      await audit(me, "Job run: etims", "job", "etims", text.slice(0, 200));
      return { detail: text.slice(0, 200) };
    }
    throw fail("Unknown job", 400);
  },

  errors: async () => ({
    errors: (await listRecords<any>("error", { limit: 300 }))
      .map((e) => ({ id: e.id, status: e.status, ...e.data }))
      .sort((a: any, b: any) => (b.last > a.last ? 1 : -1)),
  }),

  "error-clear": async (me, b) => {
    let q = db().from("platform_records").delete().eq("kind", "error");
    if (b.id) q = q.eq("id", String(b.id));
    const { error } = await q;
    if (error) throw fail(error.message, 500);
    await audit(
      me,
      "Errors cleared",
      "error",
      b.id ? String(b.id) : null,
      b.id ? "one" : "all",
    );
    return {};
  },

  data: async () => {
    const tables = [
      "app_kv",
      "stations",
      "profiles",
      "station_members",
      "payment_transactions",
      "sales_ledger",
      "etims_documents",
      "user_documents",
      "immutable_audit_log",
      "founder_audit_log",
      "platform_records",
    ];
    const counts = await Promise.all(
      tables.map(async (t) => {
        const { count, error } = await db()
          .from(t)
          .select("*", { count: "exact", head: true });
        return { table: t, rows: error ? null : count || 0 };
      }),
    );
    return { counts };
  },

  audit: async (_me, b) => {
    const from = Math.max(0, Number(b.from) || 0);
    const { data, error } = await db()
      .from("founder_audit_log")
      .select("id,action,entity_type,entity_id,metadata,created_at")
      .order("created_at", { ascending: false })
      .range(from, from + 99);
    if (error) throw fail(error.message, 500);
    return {
      rows: (data || []).map((r: any) => ({
        id: r.id,
        what: r.action,
        about: r.entity_type,
        detail: r.metadata?.detail || "",
        by: r.metadata?.by || "",
        severity: r.metadata?.severity || "info",
        at: r.created_at,
      })),
    };
  },
};

function withoutSecrets(v: any): any {
  if (Array.isArray(v)) return v.map(withoutSecrets);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      typeof x === "string" &&
      x &&
      /secret|passw|passkey|token|api_?key|consumer_?key|cmc_?key|^pin$/i.test(
        k,
      )
        ? "(left out)"
        : withoutSecrets(x),
    ]),
  );
}

/** Everything saved for one station, as a packed file. */
async function exportStation(me: Me, b: Body): Promise<Response> {
  const s = (await allStations()).find((x) => x.id === b.id);
  if (!s) throw fail("Station not found", 404);
  const rows: unknown[] = [];
  for (let at = 0; ; at += 500) {
    const { data, error } = await db()
      .from("app_kv")
      .select("id,collection,data,updated_at")
      .eq("station_id", s.id)
      .order("id", { ascending: true })
      .range(at, at + 499);
    if (error) throw fail(error.message, 500);
    rows.push(
      ...(data || [])
        // Passwords and keys of the station are not in the file.
        .map((r: any) => ({
          ...r,
          data: withoutSecrets(decodeStored(r.data)),
        })),
    );
    if ((data || []).length < 500) break;
  }
  const file = gzipSync(
    JSON.stringify({ station: s, savedAt: new Date().toISOString(), rows }),
  );
  if (file.length > 4_000_000)
    throw fail(
      "This station is too big for one file. Use its own backup page.",
      413,
    );
  await audit(me, "Backup taken", "station", s.id, s.name, "warning");
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": "application/gzip",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="station-${s.id}.json.gz"`,
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const me = await founderOf(request);
    const body = ((await request.json().catch(() => ({}))) || {}) as Body;
    const action = String(body.action || "");
    guard(me, action, body);
    if (action === "station-export") return await exportStation(me, body);
    const run = Object.prototype.hasOwnProperty.call(ACTIONS, action)
      ? ACTIONS[action]
      : null;
    if (!run) throw fail("Unknown action", 400);
    return json({ success: true, ...((await run(me, body)) as object) });
  } catch (e) {
    const x = e as Error & Partial<Record<string, boolean>>;
    for (const need of ["needCode", "needSecond", "needFresh"])
      if (x[need])
        return json({ success: false, [need]: true, error: x.message }, 403);
    return errorResponse(e);
  }
}

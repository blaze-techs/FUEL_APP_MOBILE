/** The app on an invented database: no real server is ever asked. */
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const UID = "11111111-1111-4111-8111-111111111111",
  SID = "22222222-2222-4222-8222-222222222222";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 86400;
const tok =
  b64({ alg: "HS256", typ: "JWT" }) +
  "." +
  b64({ sub: UID, role: "authenticated", exp }) +
  ".x";
const user = {
  id: UID,
  aud: "authenticated",
  role: "authenticated",
  email: "qa@example.test",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "email" },
  user_metadata: { full_name: "QA Owner" },
  created_at: "2026-01-01T00:00:00Z",
};
const session = {
  access_token: tok,
  refresh_token: "r",
  token_type: "bearer",
  expires_in: 86400,
  expires_at: exp,
  user,
};
async function start(opts = {}) {
  const st = {
    country: "KE",
    currency: "KES",
    currency_symbol: "KSh",
    timezone: "Africa/Nairobi",
    location: "Lodwar, Kenya",
    ...opts.station,
  };
  const db = {
    stations: [
      {
        id: SID,
        owner_id: UID,
        name: "QA Station",
        code: "QA001",
        phone: "+254700000000",
        email: "qa@example.test",
        tax_rate: 16,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        ...st,
      },
    ],
    profiles: [
      { id: UID, name: "QA Owner", role: "user", email: "qa@example.test" },
    ],
    app_kv: [],
    ...(opts.db || {}),
  };
  const b = await chromium.launch({ args: opts.args || [] });
  const ctx = await b.newContext({
    viewport: opts.viewport || { width: 1366, height: 900 },
    timezoneId: opts.tz || "Africa/Nairobi",
    locale: "en-KE",
    serviceWorkers: "block",
    bypassCSP: !!opts.bypassCSP,
    permissions: opts.permissions || [],
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    ...opts.context,
  });
  const log = [];
  const missing = new Set();
  await ctx.route("**/*", async (r) => {
    const q = r.request(),
      u = new URL(q.url());
    if (
      ["localhost", "127.0.0.1"].includes(u.hostname) &&
      !u.pathname.startsWith("/api/")
    )
      return r.continue();
    if (u.protocol === "data:" || u.protocol === "blob:") return r.continue();
    const H = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
      "access-control-expose-headers": "*",
    };
    const J = (b, s = 200, h = {}) =>
      r.fulfill({
        status: s,
        headers: { ...H, ...h },
        contentType: "application/json",
        body: JSON.stringify(b),
      });
    if (u.pathname.startsWith("/api/")) {
      missing.add("API " + u.pathname);
      return J({ error: "offline mock" }, 503);
    }
    if (u.hostname !== "mock.supabase.co") {
      missing.add("EXT " + u.hostname);
      return r.abort();
    }
    if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: H });
    if (u.pathname.startsWith("/auth/v1/user")) return J(user);
    if (u.pathname.startsWith("/auth/v1/")) return J(session);
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const n = u.pathname.split("/").pop();
      let p = {};
      try {
        p = q.postDataJSON() || {};
      } catch {}
      if (n === "upsert_app_kv_versioned") {
        let row = db.app_kv.find((x) => x.id === p.p_id);
        if (
          row &&
          p.p_expected_version != null &&
          row.version !== p.p_expected_version
        )
          return J({
            ok: false,
            id: row.id,
            version: row.version,
            data: row.data,
          });
        if (!row) {
          row = { id: p.p_id, version: 0 };
          db.app_kv.push(row);
        }
        Object.assign(row, {
          owner_id: p.p_owner_id,
          station_id: p.p_station_id,
          collection: p.p_collection,
          data: p.p_data,
          version: row.version + 1,
          updated_at: new Date().toISOString(),
        });
        return J({
          ok: true,
          id: row.id,
          version: row.version,
          updated_at: row.updated_at,
          data: row.data,
        });
      }
      missing.add("RPC " + n);
      return J([]);
    }
    if (u.pathname.startsWith("/rest/v1/")) {
      const t = u.pathname.split("/")[3];
      missing.add("TBL " + t);
      const T = db[t] || (db[t] = []);
      let rows = T;
      for (const [k, v] of u.searchParams) {
        if (
          [
            "select",
            "order",
            "limit",
            "offset",
            "on_conflict",
            "columns",
            "or",
            "and",
          ].includes(k) ||
          k.includes(".")
        )
          continue;
        const m = /^(not\.)?(eq|neq|in|gte|lte|like|ilike|is)\.(.*)$/.exec(v);
        if (!m) continue;
        const o = m[2],
          x = m[3];
        rows = rows.filter((w) => {
          const y = w[k];
          let z =
            o === "eq"
              ? String(y) === x
              : o === "neq"
                ? String(y) !== x
                : o === "in"
                  ? x
                      .slice(1, -1)
                      .split(",")
                      .map((s) => s.replace(/"/g, ""))
                      .includes(String(y))
                  : o === "gte"
                    ? String(y) >= x
                    : o === "lte"
                      ? String(y) <= x
                      : o === "is"
                        ? x === "null"
                          ? y == null
                          : String(y) === x
                        : o === "like" || o === "ilike"
                          ? new RegExp(
                              "^" +
                                x
                                  .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
                                  .replace(/%/g, ".*")
                                  .replace(/_/g, ".") +
                                "$",
                              o === "ilike" ? "i" : "",
                            ).test(String(y))
                          : true;
          return m[1] ? !z : z;
        });
      }
      if (q.method() === "POST") {
        let p = q.postDataJSON();
        p = Array.isArray(p) ? p : [p];
        const out = p.map((x) => {
          const id = x.id || crypto.randomUUID();
          const e = T.find((w) => w.id === id);
          const w = e || { id, created_at: new Date().toISOString() };
          Object.assign(w, x);
          if (!e) T.push(w);
          return w;
        });
        rows = out;
      } else if (q.method() === "PATCH") {
        rows.forEach((w) => Object.assign(w, q.postDataJSON()));
      } else if (q.method() === "DELETE") {
        db[t] = T.filter((w) => !rows.includes(w));
      }
      if (u.searchParams.get("offset") || u.searchParams.get("limit")) {
        const o = +(u.searchParams.get("offset") || 0),
          l = +(u.searchParams.get("limit") || 1e9);
        if (q.method() === "GET") rows = rows.slice(o, o + Math.min(l, 1000));
      }
      const one = (q.headers().accept || "").includes("vnd.pgrst.object");
      if (one)
        return rows.length
          ? J(rows[0])
          : J({ code: "PGRST116", message: "0 rows" }, 406);
      return J(rows, q.method() === "POST" ? 201 : 200, {
        "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`,
      });
    }
    if (u.pathname.startsWith("/storage")) return J([]);
    return J({}, 404);
  });
  await ctx.addInitScript(
    ([s, sid, extra]) => {
      if (localStorage.getItem("__seed")) return;
      localStorage.setItem("__seed", "1");
      localStorage.setItem("sb-mock-auth-token", JSON.stringify(s));
      localStorage.setItem("fuelpro_token", s.access_token);
      localStorage.setItem(
        "fuelpro_auth_identity",
        JSON.stringify({
          id: s.user.id,
          authId: "supabase_" + s.user.id,
          authMethod: "email",
          email: s.user.email,
          emailVerified: true,
          name: "QA Owner",
          role: "user",
        }),
      );
      localStorage.setItem("fuelpro_setup_complete", "true");
      for (const [k, v] of Object.entries(extra || {}))
        localStorage.setItem(k, v);
    },
    [session, SID, opts.ls],
  );
  const p = await ctx.newPage();
  const born = Date.now();
  p.cur = "boot";
  p.on("pageerror", (e) =>
    log.push([p.cur, "PAGEERR", e.message.slice(0, 300)]),
  );
  p.on("console", (m) => {
    const t = m.text();
    if (
      m.type() === "error" &&
      !/Failed to load resource|WebSocket|ERR_FAILED|net::/.test(t)
    )
      log.push([p.cur, "CONSOLE", t.slice(0, 300)]);
  });
  p.on("dialog", (d) => {
    log.push([p.cur, "DIALOG", d.message().slice(0, 200)]);
    d.accept().catch(() => {});
  });
  await p.goto((process.env.BASE || "http://localhost:5000") + "/", {
    waitUntil: "domcontentloaded",
  });
  return { b, ctx, p, log, missing, db, UID, SID, born };
}
const go = (p, t) =>
  p.evaluate(
    (t) => window.dispatchEvent(new CustomEvent("changeTab", { detail: t })),
    t,
  );
module.exports = { start, go, UID, SID };

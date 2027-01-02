/**
 * Production integration dispatcher.
 *
 * All browser-originated integration calls require a valid Supabase session
 * and station-scoped permission. Provider credentials are accepted only for
 * the authenticated station owner/operator and are never treated as a
 * substitute for application authentication.
 */
import type { IncomingMessage, ServerResponse } from "http";
import { dispatchIntegration } from "./_lib/integrations-core.js";
import {
  findPaymentByKey,
  linkPayment,
  releasePayment,
  reservePayment,
  settlePayment,
  type PaymentOutcome,
} from "./_lib/payment-ledger.js";
import { supabaseAdmin } from "./_lib/supabase-admin.js";

interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
}

function wrapRes(res: ServerResponse): ApiResponse {
  const r = res as ApiResponse;
  r.status = (code: number) => {
    res.statusCode = code;
    return r;
  };
  r.json = (body: unknown) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  };
  return r;
}

function setCors(req: IncomingMessage, res: ServerResponse): void {
  const origin = String(req.headers.origin || "");
  const allowed = new Set([
    "https://fuel-app-mobile.vercel.app",
    "https://fuel-app-mobile.pages.dev",
  ]);
  if (allowed.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

async function readBody(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 512_000) {
        req.destroy();
        resolve({});
      }
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(data || "{}");
        resolve(
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {},
        );
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

async function authenticateBearer(req: IncomingMessage): Promise<string> {
  if (!supabaseAdmin)
    throw Object.assign(new Error("Server unavailable"), { status: 500 });
  const raw = String(req.headers.authorization || "");
  const token = raw.replace(/^Bearer\s+/i, "").trim();
  if (!token)
    throw Object.assign(new Error("Missing bearer token"), { status: 401 });
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) {
    throw Object.assign(new Error("Unauthorized"), { status: 401 });
  }
  return data.user.id;
}

async function requireStationAccess(
  userId: string,
  body: Record<string, unknown>,
  action: string,
): Promise<void> {
  const stationId = String(body.stationId || body.station_id || "").trim();

  // Public, non-mutating health ping does not require station scope.
  if (action === "ping") return;

  if (!stationId) {
    // Connection tests do not mutate station data, so they can be authenticated
    // with the user's session alone. For operational sends, infer the station
    // only when the user has exactly one accessible station; otherwise the
    // caller must supply stationId to avoid cross-station ambiguity.
    if (
      ["mpesa-connection-test", "kra-etims-init", "kopokopo-pull"].includes(
        action,
      )
    ) {
      return;
    }
    if (!supabaseAdmin) {
      throw Object.assign(new Error("Server unavailable"), { status: 500 });
    }
    const [{ data: owned }, { data: assigned }] = await Promise.all([
      supabaseAdmin.from("stations").select("id").eq("owner_id", userId),
      supabaseAdmin
        .from("station_role_assignments")
        .select("station_id")
        .eq("user_id", userId)
        .eq("is_active", true),
    ]);
    const ids = new Set<string>([
      ...(owned || []).map((r: any) => String(r.id)),
      ...(assigned || []).map((r: any) => String(r.station_id)),
    ]);
    if (ids.size === 1) {
      body.stationId = [...ids][0];
      return;
    }
    throw Object.assign(
      new Error("stationId is required when the account has multiple stations"),
      { status: 400 },
    );
  }

  if (!supabaseAdmin) {
    throw Object.assign(new Error("Server unavailable"), { status: 500 });
  }

  const { data: station, error: stationError } = await supabaseAdmin
    .from("stations")
    .select("owner_id")
    .eq("id", stationId)
    .maybeSingle();

  if (stationError) {
    throw Object.assign(new Error(stationError.message), { status: 500 });
  }

  if (station?.owner_id === userId) return;

  const { data: assignment } = await supabaseAdmin
    .from("station_role_assignments")
    .select("role")
    .eq("station_id", stationId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (assignment?.role) return;

  const { data: member } = await supabaseAdmin
    .from("team_members")
    .select("role")
    .eq("station_id", stationId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (!member?.role) {
    throw Object.assign(new Error("No access to this station"), {
      status: 403,
    });
  }
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const out = wrapRes(res);
  setCors(req, res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const wanted = new URLSearchParams((req.url || "").split("?")[1] || "").get(
    "action",
  );
  // Other systems read with GET; everything else here changes something.
  if (
    req.method !== "POST" &&
    !(req.method === "GET" && wanted === "api-read")
  ) {
    out.status(405).json({ success: false, error: "POST required" });
    return;
  }

  const qs = Object.fromEntries(
    new URLSearchParams((req.url || "").split("?")[1] || ""),
  );
  const action = String(qs.action || "").trim();
  const body = req.method === "GET" ? {} : await readBody(req);
  if (action === "api-read")
    body.apiKey = String(req.headers.authorization || "")
      .replace(/^Bearer\s+/i, "")
      .trim();

  if (!action) {
    out.status(400).json({ success: false, error: "Missing action parameter" });
    return;
  }

  try {
    // Public, unauthenticated actions. Redeeming a Company QR / access grant
    // is inherently anonymous: the member has no Supabase session, the bearer
    // token IS the grant code, and the handler validates revocation, expiry,
    // enablement and the use cap server-side with the service role. Requiring
    // a session here made every legitimate QR redemption fail with 401.
    // Keep this list minimal and only for actions that authenticate via their
    // own payload credential.
    const PUBLIC_ACTIONS = new Set([
      "company-grant-redeem",
      "company-grant-data",
      // A name and password, or the pass given for them, are checked inside.
      "member-data",
      "member-ask",
      // The owner's API key is checked inside.
      "api-read",
      // Anonymous, best-effort analytics for a public station mini site. The
      // visitor has no session by definition (the site is public), and the
      // handler validates the slug itself. It writes nothing but a counter.
      "mini-site-view",
      // Same reasoning for a customer account link: the customer is
      // unauthenticated, and only a counter is written. `customer-portal-stats`
      // is deliberately NOT here — that is the owner reading their own link's
      // analytics, so it stays behind the normal bearer check.
      "customer-portal-view",
    ]);
    const userId = PUBLIC_ACTIONS.has(action)
      ? ""
      : await authenticateBearer(req);
    if (!PUBLIC_ACTIONS.has(action)) {
      await requireStationAccess(userId, body, action);
    }

    // Never allow the browser to impersonate another application user.
    body.authenticatedUserId = userId;

    const stationId = String(body.stationId || "").trim();
    const provider =
      action === "mpesa-stk-push"
        ? "mpesa"
        : action === "payhero-stk-push"
          ? "payhero"
          : null;

    // A double tap or a retry must not prompt the customer to pay twice.
    const sent = provider
      ? await findPaymentByKey(
          stationId,
          String(body.idempotencyKey || "").trim(),
        )
      : null;
    const again = (row: NonNullable<typeof sent>) => {
      // Written down but without an answer yet: nothing to ask about.
      const waiting = String(row.provider_reference || "").startsWith(
        "request:",
      );
      out.status(waiting ? 409 : 200).json(
        waiting
          ? {
              success: false,
              uncertain: true,
              error:
                "This request was already sent. Check the customer's phone before sending another.",
            }
          : {
              success: true,
              duplicate: true,
              reference: row.provider_reference,
              checkout_request_id: row.checkout_request_id,
              merchant_request_id: row.merchant_request_id,
            },
      );
    };
    if (sent) return again(sent);

    // Sandbox payments are not money and never enter the ledger.
    const live =
      (body.creds as { environment?: string } | undefined)?.environment ===
        "production" || String(action).startsWith("payhero");

    const held =
      provider && live && stationId
        ? await reservePayment({ provider, body, userId })
        : null;
    if (held?.taken) {
      const first = await findPaymentByKey(
        stationId,
        String(body.idempotencyKey || "").trim(),
      );
      if (first) return again(first);
    }

    const result = await dispatchIntegration(action, body);
    if (provider) result.live = live;

    if (held) {
      const reference = String(
        result.reference || result.checkout_request_id || "",
      ).trim();
      let problem = held.id ? null : held.problem || "not recorded";
      if (held.id && result.success && reference)
        problem = await linkPayment(held.id, {
          reference,
          checkoutRequestId: String(result.checkout_request_id || ""),
          merchantRequestId: String(result.merchant_request_id || ""),
        });
      else if (held.id && !result.success && !result.uncertain)
        await releasePayment(held.id, String(result.error || "refused"));
      // The customer has already been prompted, so this is not a failure:
      // reporting one would invite a second request.
      if (problem && result.success) {
        console.error("[integrations] payment not recorded:", problem);
        result.ledger_error = problem;
      }
    }

    if ((action === "mpesa-query" || action === "payhero-status") && live) {
      const settled = await settlePayment({
        stationId,
        reference: String(body.checkoutRequestId || body.reference || ""),
        outcome: (result.outcome as PaymentOutcome) || "pending",
        receipt: result.receipt ? String(result.receipt) : undefined,
        resultCode:
          result.result_code == null ? undefined : String(result.result_code),
        resultDescription: result.result_desc
          ? String(result.result_desc)
          : undefined,
      });
      if (settled.receipt) result.receipt = settled.receipt;
    }

    // Propagate the handler's own status code. Collapsing EVERY failure to
    // 502 made a definitive denial (invalid / revoked / expired / used-up
    // grant) indistinguishable from a genuine backend outage, so the member
    // page silently fell back to a stale published copy and showed prices
    // that contradicted the owner's live station. `code` is the handler's
    // declared status (400/404/409/503…); only an undeclared failure is 502.
    const declared = Number(
      (result as { code?: unknown }).code as number | undefined,
    );
    const status = result.success
      ? 200
      : Number.isFinite(declared) && declared >= 400 && declared <= 599
        ? declared
        : 502;
    out.status(status).json(result);
  } catch (e) {
    const err = e as { status?: number; message?: string };
    out.status(Number(err.status) || 500).json({
      success: false,
      error: err.message || "Integration request failed",
    });
  }
}

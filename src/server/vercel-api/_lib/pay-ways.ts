/**
 * The companies that take the money for the plans. Each one can start a payment
 * and say, when asked by this server, whether it was paid. Nothing that comes
 * from a browser or from a returning page is believed.
 */
import type { Money, PayWay } from "../../../react-app/lib/plans.js";
import { fail } from "./platform.js";
import { readSecrets } from "./vault.js";

export type Provider = Exclude<PayWay, "manual">;
export const PROVIDERS: Record<
  Provider,
  {
    name: string;
    fields: Array<{
      key: string;
      label: string;
      /** Can be read aloud: a shortcode, not a key. */
      open?: boolean;
      options?: string[];
      optional?: boolean;
    }>;
  }
> = {
  mpesa: {
    name: "M-PESA (Safaricom Daraja)",
    fields: [
      { key: "consumerKey", label: "Consumer key" },
      { key: "consumerSecret", label: "Consumer secret" },
      { key: "passkey", label: "Passkey" },
      {
        key: "type",
        label: "Kind",
        open: true,
        options: ["paybill", "buy_goods"],
      },
      { key: "shortcode", label: "Paybill or till number", open: true },
      {
        key: "storeNumber",
        label: "Head office number of the till",
        open: true,
        optional: true,
      },
    ],
  },
  card: {
    name: "Paystack",
    fields: [{ key: "secretKey", label: "Live secret key (sk_live_…)" }],
  },
  flutterwave: {
    name: "Flutterwave",
    fields: [{ key: "secretKey", label: "Live secret key (FLWSECK-…)" }],
  },
  stripe: {
    name: "Stripe",
    fields: [
      { key: "secretKey", label: "Live secret key (sk_live_… or rk_live_…)" },
    ],
  },
  paypal: {
    name: "PayPal",
    fields: [
      { key: "clientId", label: "Live client ID" },
      { key: "clientSecret", label: "Live secret" },
    ],
  },
};
export const isProvider = (v: unknown): v is Provider =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(PROVIDERS, v);

export type Keys = Partial<Record<Provider, Record<string, string>>>;
export interface KeyInfo {
  from: "console" | "server" | null;
  hint?: Record<string, string>;
  savedBy?: string;
  savedAt?: string;
  /** Saved, but the lock of the server has changed since. */
  broken?: boolean;
}

/** Keys that were put on the server by hand, from before the console had them. */
function onServer(): Keys {
  const e = process.env;
  const out: Keys = {};
  if (e.PAYSTACK_SECRET_KEY) out.card = { secretKey: e.PAYSTACK_SECRET_KEY };
  if (
    e.MPESA_CONSUMER_KEY &&
    e.MPESA_CONSUMER_SECRET &&
    e.MPESA_PASSKEY &&
    e.MPESA_SHORTCODE &&
    (e.MPESA_ENVIRONMENT || "production") !== "sandbox"
  )
    out.mpesa = {
      consumerKey: e.MPESA_CONSUMER_KEY,
      consumerSecret: e.MPESA_CONSUMER_SECRET,
      passkey: e.MPESA_PASSKEY,
      shortcode: e.MPESA_SHORTCODE,
      type: e.MPESA_ACCOUNT_TYPE === "buy_goods" ? "buy_goods" : "paybill",
    };
  return out;
}

/** The keys in use: those of the console go before those on the server. */
export async function payKeys(): Promise<{
  keys: Keys;
  info: Record<Provider, KeyInfo>;
}> {
  const server = onServer();
  const saved = await readSecrets();
  const keys: Keys = {};
  const info = {} as Record<Provider, KeyInfo>;
  for (const p of Object.keys(PROVIDERS) as Provider[]) {
    const s = saved[p];
    if (s?.values) {
      keys[p] = s.values;
      info[p] = { from: "console", ...s.info };
    } else if (server[p]) {
      keys[p] = server[p];
      info[p] = { from: "server", broken: !!s };
    } else info[p] = { from: null, ...(s && { broken: true, ...s.info }) };
  }
  return { keys, info };
}

export const darajaOf = (k: Record<string, string> | undefined) =>
  k
    ? {
        consumerKey: k.consumerKey,
        consumerSecret: k.consumerSecret,
        passkey: k.passkey,
        shortcode: k.shortcode,
        type: (k.type === "buy_goods" ? "buy_goods" : "paybill") as
          "buy_goods" | "paybill",
        ...(k.storeNumber && { storeNumber: k.storeNumber }),
        environment: "production" as const,
      }
    : null;

/** What was typed, when it can be right at all. */
export function cleanKeys(
  p: Provider,
  given: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of PROVIDERS[p].fields) {
    const v = String(given?.[f.key] ?? "").trim();
    if (!v) {
      if (f.optional) continue;
      throw fail(`Fill in "${f.label}".`, 400);
    }
    if (/\s/.test(v) || v.length > 400)
      throw fail(`"${f.label}" cannot be right. Copy it again.`, 400);
    if (f.options && !f.options.includes(v))
      throw fail(`Choose "${f.label}".`, 400);
    out[f.key] = v;
  }
  const needs = (ok: boolean, why: string) => {
    if (!ok) throw fail(why, 400);
  };
  const k = out.secretKey || "";
  if (p === "card")
    needs(
      /^sk_live_/.test(k),
      "This is not the live secret key of Paystack. It begins with sk_live_.",
    );
  if (p === "flutterwave")
    needs(
      /^FLWSECK-/.test(k),
      "This is not the live secret key of Flutterwave. It begins with FLWSECK-.",
    );
  if (p === "stripe")
    needs(
      /^(sk|rk)_live_/.test(k),
      "This is not a live secret key of Stripe. It begins with sk_live_ or rk_live_.",
    );
  if (p === "mpesa")
    needs(
      /^\d{5,8}$/.test(out.shortcode) &&
        /^(\d{5,8})?$/.test(out.storeNumber || ""),
      "The paybill or till number has 5 to 8 figures.",
    );
  return out;
}

async function ask(
  url: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw fail("The payment company did not answer. Try again.", 502);
  });
  return {
    ok: res.ok,
    status: res.status,
    data: await res.json().catch(() => ({})),
  };
}
const bearer = (k: string) => ({ Authorization: `Bearer ${k}` });
const JSON_TYPE = { "Content-Type": "application/json" };

const PAYPAL = "https://api-m.paypal.com";
async function paypalToken(k: Record<string, string>): Promise<string> {
  const r = await ask(`${PAYPAL}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${k.clientId}:${k.clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!r.ok || !r.data.access_token)
    throw fail(
      r.data.error_description || "PayPal does not accept these keys.",
      400,
    );
  return r.data.access_token;
}

/** Asks the company whether the keys work, without moving any money. */
export async function tryKeys(
  p: Provider,
  k: Record<string, string>,
): Promise<string> {
  const refused = (name: string, said: unknown) =>
    fail(
      `${name} does not accept these keys${said ? `: ${String(said).slice(0, 160)}` : "."}`,
      400,
    );
  if (p === "mpesa") {
    const r = await ask(
      "https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials",
      {
        headers: {
          Authorization: `Basic ${Buffer.from(`${k.consumerKey}:${k.consumerSecret}`).toString("base64")}`,
        },
      },
    );
    if (!r.ok || !r.data.access_token)
      throw refused("Safaricom", r.data.errorMessage);
    return "Safaricom accepts the consumer key and secret. Ask your own phone for KSh 1 to test the passkey and the number.";
  }
  if (p === "card") {
    const r = await ask("https://api.paystack.co/balance", {
      headers: bearer(k.secretKey),
    });
    if (!r.ok || !r.data.status) throw refused("Paystack", r.data.message);
    const money = (r.data.data || []).map((b: any) => b.currency).join(", ");
    return `Paystack accepts the key.${money ? ` It takes ${money}.` : ""}`;
  }
  if (p === "flutterwave") {
    const r = await ask("https://api.flutterwave.com/v3/balances", {
      headers: bearer(k.secretKey),
    });
    if (!r.ok || r.data.status !== "success")
      throw refused("Flutterwave", r.data.message);
    return "Flutterwave accepts the key.";
  }
  if (p === "stripe") {
    const r = await ask("https://api.stripe.com/v1/balance", {
      headers: bearer(k.secretKey),
    });
    if (!r.ok || r.data.livemode !== true)
      throw refused("Stripe", r.data.error?.message);
    return "Stripe accepts the key.";
  }
  await paypalToken(k);
  return "PayPal accepts the keys.";
}

export interface Order {
  reference: string;
  amount: number;
  currency: Money;
  email: string;
  /** The page to come back to. */
  back: string;
  stationId: string;
  meta: Record<string, string>;
}

/** A page of the company where the person pays. */
export async function openCheckout(
  p: Exclude<Provider, "mpesa">,
  k: Record<string, string>,
  o: Order,
): Promise<{ url: string; checkout?: string }> {
  const meta = { product: "FuelPro", stationId: o.stationId, ...o.meta };
  const back = `${o.back}${o.back.includes("?") ? "&" : "?"}reference=${encodeURIComponent(o.reference)}`;
  const no = (name: string, said: unknown) =>
    fail(String(said || `${name} did not accept the request.`), 502);
  if (p === "card") {
    const r = await ask("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { ...bearer(k.secretKey), ...JSON_TYPE },
      body: JSON.stringify({
        email: o.email,
        amount: Math.round(o.amount * 100),
        currency: o.currency,
        reference: o.reference,
        callback_url: o.back,
        metadata: { ...meta, expectedAmount: o.amount },
      }),
    });
    const url = r.data?.data?.authorization_url;
    if (!r.ok || !r.data?.status || !url) throw no("Paystack", r.data?.message);
    return { url };
  }
  if (p === "flutterwave") {
    const r = await ask("https://api.flutterwave.com/v3/payments", {
      method: "POST",
      headers: { ...bearer(k.secretKey), ...JSON_TYPE },
      body: JSON.stringify({
        tx_ref: o.reference,
        amount: o.amount,
        currency: o.currency,
        redirect_url: back,
        customer: { email: o.email },
        customizations: { title: "FuelPro" },
        meta,
      }),
    });
    const url = r.data?.data?.link;
    if (!r.ok || r.data?.status !== "success" || !url)
      throw no("Flutterwave", r.data?.message);
    return { url };
  }
  if (p === "stripe") {
    const form = new URLSearchParams({
      mode: "payment",
      client_reference_id: o.reference,
      customer_email: o.email,
      success_url: back,
      cancel_url: back,
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": o.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(
        Math.round(o.amount * 100),
      ),
      "line_items[0][price_data][product_data][name]": "FuelPro plan",
    });
    for (const [x, v] of Object.entries(meta)) form.set(`metadata[${x}]`, v);
    const r = await ask("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        ...bearer(k.secretKey),
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": o.reference,
      },
      body: form.toString(),
    });
    if (!r.ok || !r.data?.url || !r.data?.id)
      throw no("Stripe", r.data?.error?.message);
    return { url: r.data.url, checkout: r.data.id };
  }
  const token = await paypalToken(k);
  const r = await ask(`${PAYPAL}/v2/checkout/orders`, {
    method: "POST",
    headers: {
      ...bearer(token),
      ...JSON_TYPE,
      "PayPal-Request-Id": o.reference,
    },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          custom_id: o.reference,
          description: "FuelPro plan",
          amount: { currency_code: o.currency, value: o.amount.toFixed(2) },
        },
      ],
      application_context: {
        brand_name: "FuelPro",
        user_action: "PAY_NOW",
        shipping_preference: "NO_SHIPPING",
        return_url: back,
        cancel_url: back,
      },
    }),
  });
  const url = (r.data?.links || []).find((l: any) => l.rel === "approve")?.href;
  if (!r.ok || !r.data?.id || !url) throw no("PayPal", r.data?.message);
  return { url, checkout: r.data.id };
}

export type Verdict =
  | {
      is: "paid";
      amount: number;
      currency: string;
      reference: string;
      receipt?: string;
    }
  | { is: "failed"; why: string }
  | { is: "open"; why?: string };

/** What the company says about a payment. */
export async function askCompany(
  p: Exclude<Provider, "mpesa">,
  k: Record<string, string>,
  row: {
    reference: string;
    checkout?: string;
    stationId: string;
    old: boolean;
  },
): Promise<Verdict> {
  const stationOk = (m: any) =>
    String(m?.product) === "FuelPro" && String(m?.stationId) === row.stationId;
  const wrong: Verdict = {
    is: "failed",
    why: "The payment does not match what was asked.",
  };
  /** Left open on the page of the company: it can still be paid for a day. */
  const left = (why: string): Verdict =>
    row.old ? { is: "failed", why } : { is: "open", why };
  if (p === "card") {
    const r = await ask(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(row.reference)}`,
      { headers: bearer(k.secretKey) },
    );
    const t = r.data?.data;
    if (!r.ok || !r.data?.status || !t)
      return { is: "open", why: r.data?.message };
    if (t.status === "abandoned") return left("It was not paid.");
    if (["failed", "reversed"].includes(String(t.status)))
      return { is: "failed", why: String(t.gateway_response || t.status) };
    if (t.status !== "success") return { is: "open" };
    if (!stationOk(t.metadata)) return wrong;
    return {
      is: "paid",
      amount: Number(t.amount) / 100,
      currency: String(t.currency),
      reference: String(t.reference),
    };
  }
  if (p === "flutterwave") {
    const r = await ask(
      `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(row.reference)}`,
      { headers: bearer(k.secretKey) },
    );
    const t = r.data?.data;
    if (!r.ok || !t) return left("It was not paid.");
    if (t.status === "failed")
      return row.old
        ? { is: "failed", why: String(t.processor_response || "Not paid") }
        : { is: "open", why: "It was not paid yet." };
    if (t.status !== "successful") return { is: "open" };
    if (!stationOk(t.meta)) return wrong;
    return {
      is: "paid",
      amount: Number(t.amount),
      currency: String(t.currency),
      reference: String(t.tx_ref),
      receipt: String(t.flw_ref || ""),
    };
  }
  if (!row.checkout) return left("It was not started.");
  if (p === "stripe") {
    const r = await ask(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(row.checkout)}`,
      { headers: bearer(k.secretKey) },
    );
    const t = r.data;
    if (!r.ok || !t?.id) return { is: "open", why: t?.error?.message };
    if (t.payment_status === "paid") {
      if (!stationOk(t.metadata) || t.livemode !== true) return wrong;
      return {
        is: "paid",
        amount: Number(t.amount_total) / 100,
        currency: String(t.currency).toUpperCase(),
        reference: String(t.client_reference_id),
        receipt: String(t.payment_intent || ""),
      };
    }
    return t.status === "expired"
      ? { is: "failed", why: "It was not paid in time." }
      : { is: "open", why: "It was not paid yet." };
  }
  const token = await paypalToken(k);
  const path = `${PAYPAL}/v2/checkout/orders/${encodeURIComponent(row.checkout)}`;
  let r = await ask(path, { headers: bearer(token) });
  if (!r.ok) return left("It was not paid in time.");
  if (r.data.status === "APPROVED")
    // The person agreed; the money moves when it is fetched. Once per order.
    r = await ask(`${path}/capture`, {
      method: "POST",
      headers: {
        ...bearer(token),
        ...JSON_TYPE,
        "PayPal-Request-Id": `capture-${row.reference}`,
      },
      body: "{}",
    });
  const unit = r.data?.purchase_units?.[0];
  const got = unit?.payments?.captures?.[0];
  if (!r.ok || r.data.status !== "COMPLETED" || !got)
    return r.ok
      ? left("It was not paid yet.")
      : { is: "open", why: r.data?.message };
  if (got.status === "PENDING")
    return { is: "open", why: "PayPal is still looking at this payment." };
  if (got.status !== "COMPLETED")
    return { is: "failed", why: `PayPal: ${got.status}` };
  return {
    is: "paid",
    amount: Number(got.amount?.value),
    currency: String(got.amount?.currency_code),
    reference: String(got.custom_id ?? unit.custom_id),
    receipt: String(got.id || ""),
  };
}

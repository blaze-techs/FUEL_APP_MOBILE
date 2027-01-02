/**
 * Real Integrations Core (shared by Vercel + Cloudflare Pages Functions)
 *
 * This is the REAL production integration layer. Every handler below makes an
 * actual network call to the actual institution — no simulation, no fake
 * success. When credentials are missing/invalid, the real upstream error is
 * surfaced verbatim so the user sees the true state.
 *
 * Integrations:
 *  - M-PESA Daraja (Safaricom): OAuth + STK Push + STK Query
 *  - Kopo Kopo: OAuth + pull real incoming payments
 *  - SMS: Twilio / Africa's Talking / generic HTTP gateway
 *  - Email: SendGrid / Mailgun / Resend (HTTP APIs)
 *  - WhatsApp Business: Meta Cloud API
 *  - Webhooks: signed HMAC-SHA256 POST to the station's endpoint
 *  - KRA eTIMS (OSCU): device init + real sales-invoice submission
 *
 * Trust model: station owners enter their OWN institution credentials in the
 * Integration Hub (stored owner-scoped in Supabase app_kv). The browser posts
 * those credentials to this backend over TLS; the backend uses them only to
 * call the institution and never persists them. This is the standard
 * bring-your-own-key relay pattern — the alternative (browser→institution
 * direct) is blocked by CORS and would leak secrets into the page.
 */
import type { GrantIdentity } from "./station-snapshot-for-grant.js";
import zlib from "node:zlib";
import {
  modeToReadOnly,
  resolveAccessMode,
  type AccessMode,
} from "../../../react-app/lib/access-mode.js";
import { mpesaTimestamp, normalizeKenyanPhone } from "./mpesa.js";
import type { PaymentOutcome } from "./payment-ledger.js";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface IntegrationResult {
  success: boolean;
  [key: string]: unknown;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

function err(
  message: string,
  extra?: Record<string, unknown>,
): IntegrationResult {
  return { success: false, error: message, ...extra };
}

function toBase64(s: string): string {
  // Works in Node (Vercel) and Workers (Cloudflare)
  if (typeof Buffer !== "undefined")
    return Buffer.from(s, "utf-8").toString("base64");
  return btoa(unescape(encodeURIComponent(s)));
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { _raw: text.slice(0, 500) };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// M-PESA DARAJA (Safaricom) — REAL
// ═══════════════════════════════════════════════════════════════════════════

export interface DarajaCreds {
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
  shortcode: string;
  /** Tills are paid with a different request type from paybills. */
  type?: "buy_goods" | "paybill";
  /** Head-office number of a till, when Safaricom issued one. */
  storeNumber?: string;
  environment?: "sandbox" | "production";
}

/** The number that signs requests: a till's head office, or the shortcode. */
function darajaSigner(creds: DarajaCreds): string {
  return (creds.type === "buy_goods" && creds.storeNumber) || creds.shortcode;
}

/** Accept 07.., 01.., 7.., +254.. as people type them. */
function kenyanPhone(raw: unknown): string | null {
  try {
    return normalizeKenyanPhone(String(raw || ""));
  } catch {
    return null;
  }
}

function darajaBase(env?: string): string {
  return env === "production"
    ? "https://api.safaricom.co.ke"
    : "https://sandbox.safaricom.co.ke";
}

async function darajaToken(creds: DarajaCreds): Promise<string> {
  const base = darajaBase(creds.environment);
  const auth = toBase64(`${creds.consumerKey}:${creds.consumerSecret}`);
  const res = await fetch(
    `${base}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${auth}` } },
  );
  const data = await readJson(res);
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Daraja OAuth failed (HTTP ${res.status}): ${(data.errorMessage as string) || (data.error_description as string) || JSON.stringify(data).slice(0, 200)}`,
    );
  }
  return data.access_token as string;
}

export async function mpesaConnectionTest(body: {
  creds: DarajaCreds;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (
    !creds?.consumerKey ||
    !creds?.consumerSecret ||
    !creds?.passkey ||
    !creds?.shortcode
  ) {
    return err("M-PESA Daraja credentials are incomplete.");
  }
  try {
    const token = await darajaToken(creds);
    return {
      success: true,
      service: "mpesa-daraja",
      environment: creds.environment || "sandbox",
      authenticated: Boolean(token),
    };
  } catch (e) {
    return err(`M-PESA connection test failed: ${(e as Error).message}`);
  }
}

const NO_ANSWER = (who: string) =>
  `${who} did not answer. The customer may still have been asked, so check their phone before sending another request.`;

export async function mpesaStkPush(body: {
  creds: DarajaCreds;
  phoneNumber: string;
  amount: number;
  accountReference?: string;
  transactionDesc?: string;
  callbackUrl?: string;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (
    !creds?.consumerKey ||
    !creds?.consumerSecret ||
    !creds?.passkey ||
    !creds?.shortcode
  ) {
    return err(
      "M-PESA Daraja credentials are incomplete (consumerKey, consumerSecret, passkey, shortcode required).",
    );
  }
  const phone = kenyanPhone(body.phoneNumber);
  if (!phone) return err("Enter a valid Kenyan mobile number.");
  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount < 1)
    return err("Amount must be at least KES 1.");

  let sent = false;
  try {
    const token = await darajaToken(creds);
    const base = darajaBase(creds.environment);
    const timestamp = mpesaTimestamp();
    const password = toBase64(
      `${darajaSigner(creds)}${creds.passkey}${timestamp}`,
    );
    sent = true;
    const res = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        BusinessShortCode: darajaSigner(creds),
        Password: password,
        Timestamp: timestamp,
        TransactionType:
          creds.type === "buy_goods"
            ? "CustomerBuyGoodsOnline"
            : "CustomerPayBillOnline",
        Amount: amount,
        PartyA: phone,
        PartyB: creds.shortcode,
        PhoneNumber: phone,
        CallBackURL:
          body.callbackUrl ||
          "https://fuel-app-mobile.vercel.app/api/mpesa/callback",
        // Safaricom's limits: 12 and 13 characters.
        AccountReference: (body.accountReference || "FuelPro").slice(0, 12),
        TransactionDesc: (body.transactionDesc || "Fuel purchase").slice(0, 13),
      }),
    });
    const data = await readJson(res);
    // A server error of theirs says nothing about the customer's phone.
    if (res.status >= 500 && data.ResponseCode == null && !data.errorMessage)
      return err(NO_ANSWER("Safaricom"), { uncertain: true });
    const ok = data.ResponseCode === "0";
    return {
      success: ok,
      daraja: data,
      merchant_request_id: data.MerchantRequestID,
      checkout_request_id: data.CheckoutRequestID,
      response_description: data.ResponseDescription,
      customer_message: data.CustomerMessage,
      ...(ok
        ? {}
        : {
            error:
              (data.errorMessage as string) ||
              (data.ResponseDescription as string) ||
              "Daraja rejected the request",
          }),
    };
  } catch (e) {
    return sent
      ? err(NO_ANSWER("Safaricom"), { uncertain: true })
      : err(`Daraja STK push failed: ${(e as Error).message}`);
  }
}

/**
 * What a query answer means. Until the customer responds Safaricom returns an
 * error or code 4999; neither is a result, and neither may be read as one.
 */
export function stkOutcome(data: Record<string, unknown>): PaymentOutcome {
  const code = data.ResultCode == null ? "" : String(data.ResultCode);
  if (String(data.ResponseCode) !== "0" || !code || code === "4999")
    return "pending";
  return code === "0" ? "paid" : "failed";
}

export async function mpesaStkQuery(body: {
  creds: DarajaCreds;
  checkoutRequestId: string;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (
    !creds?.consumerKey ||
    !creds?.consumerSecret ||
    !creds?.passkey ||
    !creds?.shortcode
  ) {
    return err("M-PESA Daraja credentials are incomplete.");
  }
  if (!body.checkoutRequestId) return err("checkoutRequestId is required.");
  try {
    const token = await darajaToken(creds);
    const base = darajaBase(creds.environment);
    const timestamp = mpesaTimestamp();
    const password = toBase64(
      `${darajaSigner(creds)}${creds.passkey}${timestamp}`,
    );
    const res = await fetch(`${base}/mpesa/stkpushquery/v1/query`, {
      method: "POST",
      headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        BusinessShortCode: darajaSigner(creds),
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: body.checkoutRequestId,
      }),
    });
    const data = await readJson(res);
    return {
      success: data.ResponseCode === "0",
      outcome: stkOutcome(data),
      daraja: data,
      result_code: data.ResultCode,
      result_desc: data.ResultDesc,
      ...(data.ResponseCode === "0"
        ? {}
        : { error: (data.errorMessage as string) || "Query failed" }),
    };
  } catch (e) {
    return err(`Daraja STK query failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// KOPO KOPO — REAL incoming payments pull
// ═══════════════════════════════════════════════════════════════════════════

export interface KopokopoCreds {
  clientId: string;
  clientSecret: string;
  tillNumber: string;
  environment?: "sandbox" | "production";
}

function kopokopoBase(env?: string): string {
  return env === "production"
    ? "https://api.kopokopo.com"
    : "https://sandbox.kopokopo.com";
}

export async function kopokopoPull(body: {
  creds: KopokopoCreds;
  sinceHours?: number;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (!creds?.clientId || !creds?.clientSecret) {
    return err(
      "Kopo Kopo credentials are incomplete (clientId, clientSecret required).",
    );
  }
  try {
    const base = kopokopoBase(creds.environment);
    const tokenRes = await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: "client_credentials",
      }),
    });
    const tokenData = await readJson(tokenRes);
    if (!tokenRes.ok || !tokenData.access_token) {
      return err(
        `Kopo Kopo OAuth failed (HTTP ${tokenRes.status}): ${(tokenData.error_description as string) || (tokenData.error as string) || "invalid_client"}`,
      );
    }
    const token = tokenData.access_token as string;
    const res = await fetch(`${base}/api/v1/incoming_payments`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    const data = await readJson(res);
    if (!res.ok) {
      return err(
        `Kopo Kopo incoming_payments failed (HTTP ${res.status}): ${JSON.stringify(data).slice(0, 200)}`,
      );
    }
    // Normalize the real payments into a compact list
    const raw = (data.data as Array<Record<string, unknown>>) || [];
    const payments = raw.map((p) => {
      const a = (p.attributes || {}) as Record<string, unknown>;
      const ev = (a.event || {}) as Record<string, unknown>;
      const res2 = (ev.resource || {}) as Record<string, unknown>;
      return {
        id: p.id,
        type: a.type,
        initiation_time: a.initiation_time,
        status: a.status,
        reference: res2.reference || res2.till_number,
        amount: res2.amount,
        currency: res2.currency,
        sender_phone: res2.sender_phone_number,
        sender_name: [res2.sender_first_name, res2.sender_last_name]
          .filter(Boolean)
          .join(" "),
        till_number: res2.till_number,
      };
    });
    return { success: true, payments, count: payments.length };
  } catch (e) {
    return err(`Kopo Kopo pull failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// SMS — REAL (Twilio / Africa's Talking / generic HTTP)
// ═══════════════════════════════════════════════════════════════════════════

export async function sendSms(body: {
  provider: string; // "twilio" | "africa-talking" | "custom"
  to: string;
  message: string;
  // twilio
  accountSid?: string;
  authToken?: string;
  fromNumber?: string;
  // africa's talking
  apiKey?: string;
  username?: string;
  senderId?: string;
  // custom HTTP
  customUrl?: string;
  customHeaders?: Record<string, string>;
}): Promise<IntegrationResult> {
  const to = String(body.to || "").replace(/[^\d+]/g, "");
  if (!to || to.length < 9) return err("Invalid recipient phone number.");
  if (!body.message?.trim()) return err("Message content is required.");

  try {
    if (body.provider === "twilio") {
      if (!body.accountSid || !body.authToken || !body.fromNumber) {
        return err("Twilio requires accountSid, authToken, fromNumber.");
      }
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${body.accountSid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${toBase64(`${body.accountSid}:${body.authToken}`)}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            To: to,
            From: body.fromNumber,
            Body: body.message,
          }),
        },
      );
      const data = await readJson(res);
      if (!res.ok)
        return err(
          `Twilio error ${data.code || res.status}: ${(data.message as string) || "send failed"}`,
          { twilio: data },
        );
      return {
        success: true,
        provider: "twilio",
        sid: data.sid,
        status: data.status,
      };
    }

    if (body.provider === "africa-talking") {
      if (!body.apiKey || !body.username)
        return err("Africa's Talking requires apiKey + username.");
      const res = await fetch(
        "https://api.africastalking.com/version1/messaging",
        {
          method: "POST",
          headers: {
            apiKey: body.apiKey,
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: new URLSearchParams({
            username: body.username,
            to,
            message: body.message,
            ...(body.senderId ? { from: body.senderId } : {}),
          }),
        },
      );
      const data = await readJson(res);
      const recipients = ((data.SMSMessageData as Record<string, unknown>)
        ?.Recipients || []) as Array<Record<string, unknown>>;
      const first = recipients[0];
      if (
        !res.ok ||
        (first && String(first.status).toLowerCase() !== "success")
      ) {
        return err(
          `Africa's Talking send failed: ${(first?.status as string) || JSON.stringify(data).slice(0, 160)}`,
          { at: data },
        );
      }
      return {
        success: true,
        provider: "africa-talking",
        messageId: first?.messageId,
        cost: first?.cost,
      };
    }

    // custom HTTP gateway
    if (!body.customUrl) return err("Custom SMS gateway requires a URL.");
    const res = await fetch(body.customUrl, {
      method: "POST",
      headers: {
        ...JSON_HEADERS,
        ...(body.apiKey ? { Authorization: `Bearer ${body.apiKey}` } : {}),
        ...(body.customHeaders || {}),
      },
      body: JSON.stringify({ to, from: body.senderId, message: body.message }),
    });
    const data = await readJson(res);
    if (!res.ok)
      return err(
        `SMS gateway returned HTTP ${res.status}: ${JSON.stringify(data).slice(0, 160)}`,
      );
    return { success: true, provider: "custom", response: data };
  } catch (e) {
    return err(`SMS send failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// EMAIL — REAL (SendGrid / Mailgun / Resend HTTP APIs)
// ═══════════════════════════════════════════════════════════════════════════

export async function sendEmail(body: {
  provider: string; // "sendgrid" | "mailgun" | "resend"
  to: string;
  subject: string;
  text: string;
  fromEmail: string;
  fromName?: string;
  apiKey?: string;
  domain?: string; // mailgun
  attachment?: {
    filename: string;
    contentBase64: string;
    mimeType?: string; // default application/pdf
  };
}): Promise<IntegrationResult> {
  if (!body.to?.includes("@")) return err("Invalid recipient email.");
  if (!body.apiKey) return err("Email provider API key is required.");
  try {
    if (body.provider === "sendgrid") {
      const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: { ...JSON_HEADERS, Authorization: `Bearer ${body.apiKey}` },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: body.to }] }],
          from: {
            email: body.fromEmail,
            name: body.fromName || body.fromEmail,
          },
          subject: body.subject,
          content: [{ type: "text/plain", value: body.text }],
          ...(body.attachment
            ? {
                attachments: [
                  {
                    content: body.attachment.contentBase64,
                    filename: body.attachment.filename,
                    type: body.attachment.mimeType || "application/pdf",
                    disposition: "attachment",
                  },
                ],
              }
            : {}),
        }),
      });
      if (!res.ok) {
        const data = await readJson(res);
        return err(
          `SendGrid error (HTTP ${res.status}): ${JSON.stringify(data).slice(0, 200)}`,
        );
      }
      return { success: true, provider: "sendgrid" };
    }
    if (body.provider === "mailgun") {
      if (!body.domain) return err("Mailgun requires a domain.");
      let mgHeaders: Record<string, string>;
      // FormData | URLSearchParams covers both branches below without the
      // DOM-lib-only BodyInit global (not in the server tsconfig libs).
      let mgBody: FormData | URLSearchParams;
      if (body.attachment) {
        // Multipart form (required for attachments)
        const bin = atob(body.attachment.contentBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const form = new FormData();
        form.append(
          "from",
          `${body.fromName || body.fromEmail} <${body.fromEmail}>`,
        );
        form.append("to", body.to);
        form.append("subject", body.subject);
        form.append("text", body.text);
        form.append(
          "attachment",
          new Blob([bytes], {
            type: body.attachment.mimeType || "application/pdf",
          }),
          body.attachment.filename,
        );
        mgHeaders = {
          Authorization: `Basic ${toBase64(`api:${body.apiKey}`)}`,
        };
        mgBody = form;
      } else {
        mgHeaders = {
          Authorization: `Basic ${toBase64(`api:${body.apiKey}`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        };
        mgBody = new URLSearchParams({
          from: `${body.fromName || body.fromEmail} <${body.fromEmail}>`,
          to: body.to,
          subject: body.subject,
          text: body.text,
        });
      }
      const res = await fetch(
        `https://api.mailgun.net/v3/${body.domain}/messages`,
        {
          method: "POST",
          headers: mgHeaders,
          body: mgBody,
        },
      );
      const data = await readJson(res);
      if (!res.ok)
        return err(
          `Mailgun error (HTTP ${res.status}): ${(data.message as string) || "send failed"}`,
        );
      return { success: true, provider: "mailgun", id: data.id };
    }
    // resend
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { ...JSON_HEADERS, Authorization: `Bearer ${body.apiKey}` },
      body: JSON.stringify({
        from: body.fromName
          ? `${body.fromName} <${body.fromEmail}>`
          : body.fromEmail,
        to: [body.to],
        subject: body.subject,
        text: body.text,
        ...(body.attachment
          ? {
              attachments: [
                {
                  filename: body.attachment.filename,
                  content: body.attachment.contentBase64,
                },
              ],
            }
          : {}),
      }),
    });
    const data = await readJson(res);
    if (!res.ok)
      return err(
        `Resend error (HTTP ${res.status}): ${(data.message as string) || JSON.stringify(data).slice(0, 160)}`,
      );
    return { success: true, provider: "resend", id: data.id };
  } catch (e) {
    return err(`Email send failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// WHATSAPP BUSINESS — REAL (Meta Cloud API)
// ═══════════════════════════════════════════════════════════════════════════

export async function sendWhatsApp(body: {
  phoneNumberId: string;
  token: string;
  to: string;
  message: string;
  // Optional PDF/document attachment (sent as a WhatsApp document message
  // with a public URL; the document caption carries the message text).
  documentUrl?: string;
  documentFilename?: string;
}): Promise<IntegrationResult> {
  if (!body.phoneNumberId || !body.token)
    return err("WhatsApp requires phoneNumberId + token.");
  const to = String(body.to || "").replace(/\D/g, "");
  if (!to) return err("Invalid WhatsApp recipient.");
  const hasDoc = !!(body.documentUrl && /^https:\/\//.test(body.documentUrl));
  const messageBody = hasDoc
    ? {
        messaging_product: "whatsapp",
        to,
        type: "document",
        document: {
          link: body.documentUrl,
          filename: body.documentFilename || "document.pdf",
          caption: body.message,
        },
      }
    : {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: body.message },
      };
  try {
    const res = await fetch(
      `https://graph.facebook.com/v18.0/${body.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: { ...JSON_HEADERS, Authorization: `Bearer ${body.token}` },
        body: JSON.stringify(messageBody),
      },
    );
    const data = await readJson(res);
    if (!res.ok) {
      const e = (data.error || {}) as Record<string, unknown>;
      return err(
        `WhatsApp error ${e.code || res.status}: ${(e.message as string) || "send failed"}`,
        { meta: data },
      );
    }
    const msgs = (data.messages || []) as Array<Record<string, unknown>>;
    return { success: true, provider: "whatsapp", messageId: msgs[0]?.id };
  } catch (e) {
    return err(`WhatsApp send failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// WEBHOOK — REAL signed POST (HMAC-SHA256)
// ═══════════════════════════════════════════════════════════════════════════

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function fireWebhook(body: {
  url: string;
  event: string;
  payload: Record<string, unknown>;
  secret?: string;
}): Promise<IntegrationResult> {
  let host = "";
  try {
    const u = new URL(body.url);
    if (u.protocol === "https:" && !u.username) host = u.hostname;
  } catch {
    /* said below */
  }
  if (!host) return err("The address must be a web address with https://");
  // This server must not be used to look into its own network.
  if (
    /^\[|^(localhost|.*\.(local|internal|localhost))$|^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^\d+$/i.test(
      host,
    )
  )
    return err("This address cannot be reached from the internet.");
  const payloadStr = JSON.stringify({
    event: body.event,
    timestamp: new Date().toISOString(),
    data: body.payload,
  });
  const headers: Record<string, string> = {
    ...JSON_HEADERS,
    "X-FuelPro-Event": body.event,
    "User-Agent": "FuelPro-Webhook/1.0",
  };
  if (body.secret) {
    headers["X-FuelPro-Signature"] =
      `sha256=${await hmacSha256Hex(body.secret, payloadStr)}`;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(body.url, {
      method: "POST",
      headers,
      body: payloadStr,
      signal: controller.signal,
      redirect: "manual",
    });
    clearTimeout(timer);
    const text = await res.text();
    return {
      success: res.ok,
      status: res.status,
      response: text.slice(0, 300),
      ...(res.ok
        ? {}
        : { error: `Webhook endpoint returned HTTP ${res.status}` }),
    };
  } catch (e) {
    return err(`Webhook delivery failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PAYHERO KENYA — REAL M-PESA STK Push via PayHero API v2
// (Reverse-engineered from payherokenya.com / developers.payhero.co.ke)
// ═══════════════════════════════════════════════════════════════════════════

export interface PayheroCreds {
  apiUsername: string;
  apiPassword: string;
  channelId: string;
  accountReference?: string;
}

// PayHero Africa production API. Kenya V1 endpoints remain supported at
// /api/v2. The current official host is api.payhero.africa;
// backend.payhero.co.ke is legacy.
const PAYHERO_BASE = "https://api.payhero.africa/api/v2";

export async function payheroStkPush(body: {
  creds: PayheroCreds;
  phoneNumber: string;
  amount: number;
  customerName?: string;
  transactionDesc?: string;
  callbackUrl?: string;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (!creds?.apiUsername || !creds?.apiPassword || !creds?.channelId) {
    return err(
      "PayHero credentials are incomplete (apiUsername, apiPassword, channelId required).",
    );
  }
  const phone = kenyanPhone(body.phoneNumber);
  if (!phone) return err("Enter a valid Kenyan mobile number.");
  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount < 1)
    return err("Amount must be at least KES 1.");
  const channelId = Number(creds.channelId);
  if (!Number.isFinite(channelId) || channelId <= 0)
    return err("PayHero channelId must be a positive number.");

  const externalRef =
    creds.accountReference ||
    `FUELPRO-${Date.now().toString(36).toUpperCase()}`;
  let sent = false;
  try {
    const auth = toBase64(`${creds.apiUsername}:${creds.apiPassword}`);
    // Official PayHero API v2 (verified against the PayHero PHP package +
    // docs.payhero.co.ke): POST /api/v2/payments with
    // {amount, phone_number, channel_id, provider:"m-pesa", external_reference,
    //  callback_url}. Basic auth: base64(apiUsername:apiPassword).
    sent = true;
    const res = await fetch(`${PAYHERO_BASE}/payments`, {
      method: "POST",
      headers: { ...JSON_HEADERS, Authorization: `Basic ${auth}` },
      body: JSON.stringify({
        amount,
        phone_number: phone,
        channel_id: channelId,
        provider: "m-pesa",
        external_reference: externalRef,
        customer_name: body.customerName || undefined,
        callback_url:
          body.callbackUrl ||
          "https://fuel-app-mobile.vercel.app/api/payhero/callback",
      }),
    });
    const data = await readJson(res);
    const ok =
      data.success === true ||
      (data.status as string)?.toUpperCase() === "QUEUED";
    return {
      success: ok,
      payhero: data,
      reference:
        data.reference ||
        data.merchant_reference ||
        data.external_reference ||
        data.checkout_request_id,
      checkout_request_id: data.CheckoutRequestID || data.checkout_request_id,
      status: data.status,
      ...(ok
        ? {}
        : {
            error:
              (data.errorMessage as string) ||
              (data.message as string) ||
              (data.error as string) ||
              `PayHero rejected the request (HTTP ${res.status})`,
          }),
    };
  } catch (e) {
    return sent
      ? err(NO_ANSWER("PayHero"), { uncertain: true })
      : err(`PayHero STK push failed: ${(e as Error).message}`);
  }
}

export async function payheroChannels(body: {
  creds: Pick<PayheroCreds, "apiUsername" | "apiPassword">;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (!creds?.apiUsername || !creds?.apiPassword) {
    return err(
      "PayHero credentials are incomplete (apiUsername, apiPassword required).",
    );
  }
  try {
    const auth = toBase64(`${creds.apiUsername}:${creds.apiPassword}`);
    const res = await fetch(`${PAYHERO_BASE}/payment_channels`, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
    });
    const data = await readJson(res);
    if (!res.ok) {
      return err(
        (data.error_message as string) ||
          (data.message as string) ||
          `PayHero channel list failed (HTTP ${res.status})`,
      );
    }
    return {
      success: true,
      channels: data.payment_channels || [],
      pagination: data.pagination,
    };
  } catch (e) {
    return err(`PayHero channel list failed: ${(e as Error).message}`);
  }
}

export async function payheroWallet(body: {
  creds: Pick<PayheroCreds, "apiUsername" | "apiPassword">;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (!creds?.apiUsername || !creds?.apiPassword) {
    return err(
      "PayHero credentials are incomplete (apiUsername, apiPassword required).",
    );
  }
  try {
    const auth = toBase64(`${creds.apiUsername}:${creds.apiPassword}`);
    const res = await fetch(`${PAYHERO_BASE}/wallets`, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
    });
    const data = await readJson(res);
    if (!res.ok) {
      return err(
        (data.error_message as string) ||
          (data.message as string) ||
          `PayHero wallet query failed (HTTP ${res.status})`,
      );
    }
    return {
      success: true,
      wallet: data,
      balance: data.available_balance,
      currency: data.currency,
      walletStatus: data.wallet_status,
    };
  } catch (e) {
    return err(`PayHero wallet query failed: ${(e as Error).message}`);
  }
}

const PAYHERO_DOCS_BASE = "https://backend.payhero.co.ke/api/v2";

export function payheroOutcome(status: string): PaymentOutcome | "unknown" {
  const s = status.toUpperCase();
  if (["SUCCESS", "SUCCESSFUL", "COMPLETED", "PAID"].includes(s)) return "paid";
  if (["FAILED", "FAILURE", "CANCELLED", "REJECTED", "EXPIRED"].includes(s))
    return "failed";
  return ["QUEUED", "PENDING", "PROCESSING"].includes(s)
    ? "pending"
    : "unknown";
}

export async function payheroStatus(body: {
  creds: PayheroCreds;
  reference: string;
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (!creds?.apiUsername || !creds?.apiPassword || !creds?.channelId) {
    return err("PayHero credentials are incomplete.");
  }
  if (!body.reference) return err("reference is required.");
  try {
    const auth = toBase64(`${creds.apiUsername}:${creds.apiPassword}`);
    const headers = { ...JSON_HEADERS, Authorization: `Basic ${auth}` };
    const query = `/transaction-status?reference=${encodeURIComponent(body.reference)}`;
    // docs.payhero.co.ke documents GET ?reference= on PAYHERO_DOCS_BASE. The
    // other two forms cover accounts served from the newer host.
    const attempts: Array<() => Promise<Response>> = [
      () => fetch(PAYHERO_DOCS_BASE + query, { headers }),
      () => fetch(PAYHERO_BASE + query, { headers }),
      () =>
        fetch(`${PAYHERO_BASE}/transaction-status`, {
          method: "POST",
          headers,
          body: JSON.stringify({ request_id: body.reference }),
        }),
    ];
    let data: Record<string, unknown> = {};
    let status = "";
    for (const attempt of attempts) {
      try {
        const res = await attempt();
        const answer = await readJson(res);
        data = answer;
        status = String(
          answer.status || answer.transaction_status || "",
        ).toUpperCase();
        if (res.ok && payheroOutcome(status) !== "unknown") break;
        status = "";
      } catch {
        // Try the next form.
      }
    }
    const outcome = payheroOutcome(status);
    return {
      // Only a finished, successful payment. `data.success` is also true for a
      // request that is merely queued.
      success: outcome === "paid",
      outcome: outcome === "unknown" ? "pending" : outcome,
      payhero: data,
      status: status || "PENDING",
      receipt: data.provider_reference || data.third_party_reference,
      result_code: data.ResultCode,
      result_desc: data.ResultDesc || data.message,
      ...(status
        ? {}
        : {
            error: (data.message as string) || "PayHero gave no payment status",
          }),
    };
  } catch (e) {
    return err(`PayHero status query failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// KRA eTIMS (OSCU) — REAL tax-authority integration
// ═══════════════════════════════════════════════════════════════════════════

export interface EtimsCreds {
  tin: string; // KRA PIN (e.g. P051234567X)
  bhfId: string; // branch id ("00" for HQ)
  cmcKey: string; // CMC key from the KRA eTIMS portal
  environment?: "sandbox" | "production";
}

function etimsBase(env?: string): string {
  return env === "production"
    ? "https://etims.kra.go.ke/etims-api"
    : "https://etims-api-sbx.kra.go.ke/etims-api";
}

/** Real KRA eTIMS device initialization (selectInitInfo). Validates creds. */
export async function kraEtimsInit(
  creds: EtimsCreds,
): Promise<IntegrationResult> {
  if (!creds?.tin || !creds?.bhfId || !creds?.cmcKey) {
    return err(
      "eTIMS requires tin (KRA PIN), bhfId (branch id), cmcKey (from the KRA eTIMS portal).",
    );
  }
  try {
    const res = await fetch(`${etimsBase(creds.environment)}/selectInitInfo`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        tin: creds.tin,
        bhfId: creds.bhfId,
        cmcKey: creds.cmcKey,
      }),
    });
    const data = await readJson(res);
    const ok = data.resultCd === "000";
    return {
      success: ok,
      kra: data,
      taxpayer: ((data.data || {}) as Record<string, unknown>).taxprNm,
      ...(ok
        ? {}
        : {
            error: `KRA eTIMS init rejected: ${(data.resultMsg as string) || `resultCd ${data.resultCd}`}`,
          }),
    };
  } catch (e) {
    return err(`KRA eTIMS init failed: ${(e as Error).message}`);
  }
}

export interface EtimsInvoiceItem {
  itemNm: string;
  qty: number;
  prc: number; // unit price (tax-inclusive)
  taxTyCd?: string; // "A"=16% standard, "B"=8%, "C"=0%, "D"=exempt, "E"=non-vat
}

/** Real KRA eTIMS sales-invoice submission (insertSalesInvoice). */
export async function kraEtimsInvoice(body: {
  creds: EtimsCreds;
  custTin?: string;
  custNm?: string;
  trdInvcNo: string; // trader invoice number
  items: EtimsInvoiceItem[];
  paymentType?: string; // "01" cash, "02" credit, "03" cash/credit, "04" bank, "05" card, "06" mobile money
}): Promise<IntegrationResult> {
  const { creds } = body;
  if (!creds?.tin || !creds?.bhfId || !creds?.cmcKey) {
    return err(
      "eTIMS requires tin, bhfId, cmcKey (configure in POS Tax Settings).",
    );
  }
  if (!body.items?.length) return err("Invoice must have at least one item.");

  // Compute the tax-type buckets (eTIMS groups by tax class)
  const buckets: Record<
    string,
    { taxblAmt: number; taxAmt: number; totAmt: number; taxRt: number }
  > = {};
  const RATES: Record<string, number> = { A: 16, B: 8, C: 0, D: 0, E: 0 };
  let totAmt = 0;
  const itemList = body.items.map((it, idx) => {
    const ty = it.taxTyCd || "A";
    const rate = RATES[ty] ?? 16;
    const splyAmt = Math.round(it.qty * it.prc * 100) / 100;
    const taxblAmt = Math.round((splyAmt / (1 + rate / 100)) * 100) / 100;
    const taxAmt = Math.round((splyAmt - taxblAmt) * 100) / 100;
    totAmt += splyAmt;
    if (!buckets[ty])
      buckets[ty] = { taxblAmt: 0, taxAmt: 0, totAmt: 0, taxRt: rate };
    buckets[ty].taxblAmt += taxblAmt;
    buckets[ty].taxAmt += taxAmt;
    buckets[ty].totAmt += splyAmt;
    return {
      itemSeq: idx + 1,
      itemCd: `KE2NTNG00000${idx + 1}`,
      itemClsCd: "99010000",
      itemNm: it.itemNm.slice(0, 100),
      pkgUnitCd: "NT",
      pkg: 1,
      qtyUnitCd: "U",
      qty: it.qty,
      prc: it.prc,
      splyAmt,
      dcRt: 0,
      dcAmt: 0,
      taxTyCd: ty,
      taxblAmt,
      taxAmt,
      totAmt: splyAmt,
    };
  });
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const b = (ty: string) =>
    buckets[ty] || { taxblAmt: 0, taxAmt: 0, totAmt: 0, taxRt: RATES[ty] ?? 0 };
  const now = new Date();
  const dt = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;

  const payload = {
    tin: creds.tin,
    bhfId: creds.bhfId,
    cmcKey: creds.cmcKey,
    trdInvcNo: body.trdInvcNo,
    invcNo: Number(String(Date.now()).slice(-9)),
    custTin: body.custTin || "",
    custNm: body.custNm || "",
    salesTyCd: "N",
    rcptTyCd: "S",
    pmtTyCd: body.paymentType || "01",
    salesSttsCd: "02",
    cfmDt: dt,
    salesDt: dt.slice(0, 8),
    totItemCnt: itemList.length,
    taxblAmtA: r2(b("A").taxblAmt),
    taxblAmtB: r2(b("B").taxblAmt),
    taxblAmtC: r2(b("C").taxblAmt),
    taxblAmtD: r2(b("D").taxblAmt),
    taxblAmtE: r2(b("E").taxblAmt),
    taxRtA: 16,
    taxRtB: 8,
    taxRtC: 0,
    taxRtD: 0,
    taxRtE: 0,
    taxAmtA: r2(b("A").taxAmt),
    taxAmtB: r2(b("B").taxAmt),
    taxAmtC: r2(b("C").taxAmt),
    taxAmtD: r2(b("D").taxAmt),
    taxAmtE: r2(b("E").taxAmt),
    totTaxblAmt: r2(itemList.reduce((s, i) => s + i.taxblAmt, 0)),
    totTaxAmt: r2(itemList.reduce((s, i) => s + i.taxAmt, 0)),
    totAmt: r2(totAmt),
    prchrAcptcYn: "Y",
    regrId: creds.tin,
    regrNm: creds.tin,
    modrId: creds.tin,
    modrNm: creds.tin,
    receipt: {
      custTin: body.custTin || "",
      prchrAcptcYn: "Y",
      rptNo: 1,
      trdeNm: "",
      adrs: "",
      topMsg: "",
      btmMsg: "",
    },
    itemList,
  };

  try {
    const res = await fetch(
      `${etimsBase(creds.environment)}/insertSalesInvoice`,
      {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
      },
    );
    const data = await readJson(res);
    const ok = data.resultCd === "000";
    const d = (data.data || {}) as Record<string, unknown>;
    return {
      success: ok,
      kra: data,
      // The REAL KRA control-unit data for the receipt
      receipt_no: d.rcptNo,
      internal_data: d.intrlData,
      receipt_signature: d.rcptSign,
      qr_code_url: d.qrCodeUrl || d.qrCode,
      total_amount: d.totAmt,
      ...(ok
        ? {}
        : {
            error: `KRA eTIMS rejected the invoice: ${(data.resultMsg as string) || `resultCd ${data.resultCd}`}`,
          }),
    };
  } catch (e) {
    return err(`KRA eTIMS invoice submission failed: ${(e as Error).message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Dispatcher
// ═══════════════════════════════════════════════════════════════════════════

/** Company-grant redemption (Company QR Code feature). An UNAUTHENTICATED
 *  member redeems a shared grant code; the code is validated SERVER-side with
 *  the service role (expiry / revoked / enabled / max-uses). The grant is
 *  mirrored into `app_kv` (key `company_grant_<code>__<owner>__<station>`,
 *  compressed envelope handled transparently) so this works WITHOUT the
 *  migration. Once migrations/027 is applied, the same code ALSO prefers the
 *  `redeem_company_grant` SECURITY DEFINER RPC (atomic + write-safe). */
/** THE canonical grant mode for this server bundle.
 *
 *  `read_only` is a legacy mirror — it may only decide the mode when the
 *  canonical `access_mode` column is absent, and the returned read-only flag
 *  is DERIVED from the resolved mode. This keeps the server's judgement
 *  identical to the browser's (both import the same resolver). */
function grantAccessMode(grant: Record<string, unknown>): {
  accessMode: AccessMode;
  readOnly: boolean;
} {
  const accessMode = resolveAccessMode({
    access_mode: grant.access_mode,
    accessMode: grant["accessMode"],
    read_only: grant.read_only,
    readOnly: grant["readOnly"],
  });
  return { accessMode, readOnly: modeToReadOnly(accessMode) };
}

async function companyGrantRedeem(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const code = String(body.code ?? "").trim();
  const GRANT_CODE_RE =
    /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789]{18}$/;
  if (!GRANT_CODE_RE.test(code)) return err("Invalid grant link");

  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!SUPABASE_URL || !SERVICE_KEY)
    return err("Grant service unavailable", { code: 503 });

  const decompressValue = (data: unknown): unknown => {
    if (
      data &&
      typeof data === "object" &&
      (data as { __compressed?: boolean }).__compressed === true &&
      typeof (data as { c?: unknown }).c === "string"
    ) {
      try {
        return JSON.parse(
          zlib
            .gunzipSync(Buffer.from((data as { c: string }).c, "base64"))
            .toString(),
        );
      } catch {
        return data;
      }
    }
    if (data && typeof data === "string") {
      try {
        return JSON.parse(data);
      } catch {
        return data;
      }
    }
    return data;
  };

  try {
    // (a) Authoritative relational table FIRST. It is the source of truth for
    // revocation/expiry/usage, and matching is case-insensitive because QR
    // codes contain mixed case (a URL/QR normalisation must not break them).
    // PostgREST has no `ilike` on a uniqueness-bounded lookup, so normalise
    // both sides via `lower(code)` using the `ilike` operator.
    const authUrl = new URL("/rest/v1/company_grants", SUPABASE_URL);
    authUrl.searchParams.set(
      "select",
      "id,code,station_id,owner_id,member_name,member_role,allowed_tabs,read_only,enabled,revoked,expires_at,max_uses,uses,access_mode",
    );
    authUrl.searchParams.set("code", `ilike.${code}`);
    authUrl.searchParams.set("limit", "1");
    const authResp = await fetch(authUrl, {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
      },
    });
    if (authResp.ok) {
      const authRows = (await authResp.json()) as Record<string, unknown>[];
      if (authRows.length) {
        const row = authRows[0];
        const grantId = String(row.id ?? "");
        const stationId = String(row.station_id ?? "");
        const ownerId = String(row.owner_id ?? "");
        const resolved = grantAccessMode(row);
        const accessMode = resolved.accessMode;
        const readOnly = resolved.readOnly;
        const rawExp = row.expires_at;
        const expiresMs = rawExp ? Date.parse(String(rawExp)) : null;

        if (row.revoked === true)
          return err("This grant has been revoked.", {
            code: 404,
            reason: "revoked",
          });
        if (row.enabled === false)
          return err("This grant has been disabled by the station owner.", {
            code: 404,
            reason: "disabled",
          });
        if (
          expiresMs != null &&
          Number.isFinite(expiresMs) &&
          expiresMs < Date.now()
        )
          return err("This grant link has expired.", {
            code: 404,
            reason: "expired",
          });
        const aMax = row.max_uses == null ? null : Number(row.max_uses);
        const aUses = Number(row.uses ?? 0);
        if (aMax != null && Number.isFinite(aMax) && aUses >= aMax)
          return err("This grant link has reached its usage limit.", {
            code: 404,
            reason: "used_up",
          });

        // Best-effort usage bump on the authoritative row.
        try {
          await fetch(
            new URL(
              `/rest/v1/company_grants?id=eq.${encodeURIComponent(grantId)}`,
              SUPABASE_URL,
            ),
            {
              method: "PATCH",
              headers: {
                apikey: SERVICE_KEY,
                Authorization: `Bearer ${SERVICE_KEY}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                uses: aUses + 1,
                last_redeemed_at: new Date().toISOString(),
              }),
            },
          );
        } catch {
          /* non-fatal */
        }

        return {
          success: true,
          grantId,
          memberName: String(row.member_name ?? "Team Member"),
          memberRole: String(row.member_role ?? "Staff"),
          allowedTabs: Array.isArray(row.allowed_tabs)
            ? (row.allowed_tabs as string[])
            : [],
          readOnly,
          accessMode,
          stationId,
          stationOwnerId: ownerId,
          expiresAt:
            expiresMs != null && Number.isFinite(expiresMs)
              ? new Date(expiresMs).toISOString()
              : null,
        };
      }
    }

    // (b) Legacy app_kv mirror (grants created before the relational table).
    // `ilike` on the scoped row id so a case change in the shared link still
    // resolves; `_`/`%` in the code are escaped by parameterising the pattern.
    const apiUrl = new URL("/rest/v1/app_kv", SUPABASE_URL);
    apiUrl.searchParams.set("select", "data");
    apiUrl.searchParams.set(
      "id",
      `ilike.company_grant_${code.replace(/[%_\\]/g, (c) => `\\${c}`)}__%`,
    );
    apiUrl.searchParams.set("limit", "1");
    const resp = await fetch(apiUrl, {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
      },
    });
    if (!resp.ok) return err("Grant service unavailable", { code: 502 });
    const rows = (await resp.json()) as { data: unknown }[];
    if (!rows.length)
      return err("This grant link is not valid.", {
        code: 404,
        reason: "invalid",
      });
    const decoded = decompressValue(rows[0].data);
    if (!decoded || typeof decoded !== "object")
      return err("This grant link is not valid.", {
        code: 404,
        reason: "invalid",
      });
    const grant = decoded as Record<string, unknown>;

    // The row id is matched with `ilike`, whose `_` is a single-character
    // wildcard — so the prefix underscores could in principle reach an
    // unrelated row. Never trust the pattern: require an exact (case-folded)
    // code match on the decoded payload.
    if (String(grant.code ?? "").toLowerCase() !== code.toLowerCase()) {
      return err("This grant link is not valid.", {
        code: 404,
        reason: "invalid",
      });
    }

    const id = String(grant.id ?? "");
    const stationId = String(grant.station_id ?? grant.stationId ?? "");
    const ownerId = String(grant.owner_id ?? grant.ownerId ?? "");
    const revoked = grant.revoked === true;
    const enabled = grant.enabled !== false;
    // `expiresAt` may be stored as an ISO string OR a numeric ms-epoch (the
    // client writes `new Date(...).getTime()`). Normalize to a numeric ms.
    const rawExp = grant.expires_at ?? grant.expiresAt;
    let expiresMs: number | null = null;
    if (rawExp != null && rawExp !== "") {
      const t =
        typeof rawExp === "number" ? rawExp : Date.parse(String(rawExp));
      if (Number.isFinite(t)) expiresMs = t;
    }
    if (revoked)
      return err("This grant has been revoked.", {
        code: 404,
        reason: "revoked",
      });
    if (!enabled)
      return err("This grant has been disabled by the station owner.", {
        code: 404,
        reason: "disabled",
      });
    if (expiresMs != null && expiresMs < Date.now())
      return err("This grant link has expired.", {
        code: 404,
        reason: "expired",
      });
    const maxUses = grant.max_uses == null ? null : Number(grant.max_uses);
    const uses = Number(grant.uses ?? 0);
    if (maxUses != null && uses >= maxUses)
      return err("This grant link has reached its usage limit.", {
        code: 404,
        reason: "used_up",
      });

    // Best-effort usage bump. Update BOTH the code-keyed row (the redemption
    // source of truth) AND the owner's `company_grants` list row, so the
    // owner's QR modal shows the live "N redeems / expired" state. Both are
    // re-stored in the client's compressed envelope (`{__compressed,c,o}`).
    const upsertRow = (rowId: string, value: unknown): Promise<void> => {
      const jsonBytes = Buffer.from(JSON.stringify(value), "utf8");
      const gz = zlib.gzipSync(jsonBytes, { level: 9 });
      const payload =
        gz.length < jsonBytes.length
          ? {
              __compressed: true,
              c: gz.toString("base64"),
              o: jsonBytes.length,
            }
          : value;
      return fetch(new URL("/rest/v1/app_kv", SUPABASE_URL), {
        method: "POST",
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify({
          id: rowId,
          owner_id: ownerId,
          station_id: stationId,
          collection: "fuel_data",
          data: payload,
          updated_at: new Date().toISOString(),
        }),
      }).then(() => undefined);
    };
    const { created_at: _createdAt, ...restGrant } = grant;
    const increment = { ...restGrant, uses: uses + 1 };
    const keyId = `company_grant_${code}__${ownerId}__${stationId}`;
    try {
      await upsertRow(keyId, increment);
    } catch {
      /* non-fatal */
    }
    // Sync the usage back into the owner's list row (read → bump → write).
    try {
      const listUrl = new URL("/rest/v1/app_kv", SUPABASE_URL);
      listUrl.searchParams.set("select", "data");
      listUrl.searchParams.set(
        "id",
        `eq.company_grants__${ownerId}__${stationId}`,
      );
      listUrl.searchParams.set("limit", "1");
      const listResp = await fetch(listUrl, {
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
        },
      });
      if (listResp.ok) {
        const listRows = (await listResp.json()) as { data: unknown }[];
        if (listRows.length) {
          const listDecoded = decompressValue(listRows[0].data);
          if (Array.isArray(listDecoded)) {
            const updated = (listDecoded as Record<string, unknown>[]).map(
              (entry) => {
                if (String(entry.code ?? entry["code"] ?? "") === code) {
                  return {
                    ...entry,
                    uses: uses + 1,
                    lastRedeemedAt: Date.now(),
                  };
                }
                return entry;
              },
            );
            await upsertRow(
              `company_grants__${ownerId}__${stationId}`,
              updated,
            );
          }
        }
      }
    } catch {
      /* non-fatal */
    }

    const resolved = grantAccessMode(grant);
    return {
      success: true,
      grantId: id,
      memberName: String(
        grant.member_name ?? grant.memberName ?? "Team Member",
      ),
      memberRole: String(grant.member_role ?? grant.memberRole ?? "Staff"),
      allowedTabs: Array.isArray(grant.allowed_tabs)
        ? (grant.allowed_tabs as string[])
        : Array.isArray(grant.allowedTabs)
          ? (grant.allowedTabs as string[])
          : [],
      readOnly: resolved.readOnly,
      accessMode: resolved.accessMode,
      stationId,
      stationOwnerId: ownerId,
      expiresAt: expiresMs != null ? new Date(expiresMs).toISOString() : null,
    };
  } catch (e) {
    console.error("[company-grant-redeem] failed:", e);
    return err("Grant redemption failed", { code: 500 });
  }
}

/**
 * Authoritative station data for a shared-credential member.
 *
 * The member has no Supabase session, so RLS would block them from reading the
 * station's rows directly. This handler resolves the grant code, then reads the
 * SAME station rows the owner's app reads — server-side, with the service role
 * — so the member view can never contradict the owner view.
 *
 * Security: the grant code is the credential and is re-validated on EVERY call
 * (revocation, disablement, expiry, use cap), so revoking a link immediately
 * cuts off data access. Only station-scoped operational data is returned.
 */
async function companyGrantData(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const code = String(body.code ?? "").trim();
  if (!code) return err("A grant code is required.", { code: 400 });

  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!SUPABASE_URL || !SERVICE_KEY)
    return err("Grant service unavailable", { code: 503 });

  try {
    const { resolveGrantForAccess, buildStationSnapshotForGrant } =
      await import("./station-snapshot-for-grant.js");
    const { grant, reason } = await resolveGrantForAccess(
      code,
      SUPABASE_URL,
      SERVICE_KEY,
      String(body.grantId ?? ""),
    );
    if (!grant) {
      return err("This link is no longer valid.", {
        code: 404,
        reason: reason || "invalid",
      });
    }
    const snapshot = await buildStationSnapshotForGrant(
      grant,
      SUPABASE_URL,
      SERVICE_KEY,
    );
    return { success: true, snapshot };
  } catch (e) {
    console.error("[company-grant-data] failed:", e);
    return err("Could not load station data", { code: 500 });
  }
}

/**
 * Mini Site analytics — an anonymous, best-effort page-view counter.
 *
 * The public mini site is read by visitors with no Supabase session, so the
 * counter is incremented server-side with the service role. The counter is a
 * NON-AUTHORITATIVE convenience for the owner (it powers the "views" tile in
 * the Mini Site manager) — a failed increment must never affect the rendering
 * of the public page, and nothing here reveals station-private data.
 *
 * The slug is validated here too (not only client-side) so a crafted request
 * cannot be used to write outside the `mini_site_config` key's station scope.
 */
async function miniSiteView(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const slug = String(body.slug ?? "").trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])?$/.test(slug)) {
    return err("Invalid slug", { code: 400 });
  }
  const country = String(body.country ?? "")
    .trim()
    .toUpperCase()
    .slice(0, 2);
  if (country && !/^[A-Z]{2}$/.test(country)) {
    return err("Invalid country", { code: 400 });
  }

  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!SUPABASE_URL || !SERVICE_KEY) {
    // Analytics is optional — report success so the public page never errors.
    return { success: true, counted: false };
  }

  try {
    // Call the atomic RPC. A PostgREST upsert cannot express "+1" — with
    // `resolution=merge-duplicates` it REPLACES the row, pinning the counter
    // at 1 forever — and it cannot append to `countries` without a racable
    // read-modify-write.
    const rpcUrl = new URL("/rest/v1/rpc/minisite_record_view", SUPABASE_URL);
    const resp = await fetch(rpcUrl.toString(), {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_slug: slug, p_country: country || null }),
    });
    if (!resp.ok) {
      console.warn("[mini-site-view] rpc failed:", resp.status);
      return { success: true, counted: false };
    }
    const rows = (await resp.json()) as Array<{ views?: number }>;
    return { success: true, counted: true, views: rows?.[0]?.views ?? null };
  } catch (e) {
    console.warn("[mini-site-view] failed:", e);
    return { success: true, counted: false };
  }
}

/**
 * Record a view of a customer account link (anonymous, best-effort).
 *
 * A customer opening their account page has no session by definition, so this
 * is a PUBLIC action like `mini-site-view`. It writes nothing but a counter.
 */
async function customerPortalRecordView(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const token = String(body.token ?? "").trim();
  if (!/^[A-Za-z0-9]{10,16}$/.test(token)) {
    return err("Invalid token", { code: 400 });
  }
  const country = String(body.country ?? "")
    .trim()
    .toUpperCase()
    .slice(0, 2);
  if (country && !/^[A-Z]{2}$/.test(country)) {
    return err("Invalid country", { code: 400 });
  }

  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!SUPABASE_URL || !SERVICE_KEY) {
    // Analytics is optional — report success so the page never errors.
    return { success: true, counted: false };
  }

  try {
    // Atomic RPC, for the same reason as the station counter: a PostgREST
    // upsert cannot express "+1" and cannot append to `countries` without a
    // race.
    const rpcUrl = new URL(
      "/rest/v1/rpc/customer_portal_record_view",
      SUPABASE_URL,
    );
    const resp = await fetch(rpcUrl.toString(), {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_token: token, p_country: country || null }),
    });
    if (!resp.ok) {
      console.warn("[customer-portal-view] rpc failed:", resp.status);
      return { success: true, counted: false };
    }
    const rows = (await resp.json()) as Array<{ views?: number }>;
    return { success: true, counted: true, views: rows?.[0]?.views ?? null };
  } catch (e) {
    console.warn("[customer-portal-view] failed:", e);
    return { success: true, counted: false };
  }
}

/** Owner-side read of a link's view counter. Never increments. */
async function customerPortalViewStats(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const token = String(body.token ?? "").trim();
  if (!/^[A-Za-z0-9]{10,16}$/.test(token)) {
    return err("Invalid token", { code: 400 });
  }
  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  // `views: null` means "could not read", which the panel renders as nothing.
  // Returning 0 here would be a factual claim ("not opened yet") that the
  // server is in no position to make.
  const unreadable = {
    success: true,
    views: null,
    countries: [],
    lastViewedAt: null,
  };
  if (!SUPABASE_URL || !SERVICE_KEY) return unreadable;
  try {
    const rpcUrl = new URL(
      "/rest/v1/rpc/customer_portal_get_view_stats",
      SUPABASE_URL,
    );
    const resp = await fetch(rpcUrl.toString(), {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_token: token }),
    });
    if (!resp.ok) {
      // 404 covers the migration not being applied yet; either way the
      // counter is unknown, not zero.
      return unreadable;
    }
    const rows = (await resp.json()) as Array<{
      views?: number;
      countries?: string[];
      last_viewed_at?: string | null;
    }>;
    const row = rows?.[0];
    // A total function returns exactly one row; no row means the read did not
    // really succeed.
    if (!row) return unreadable;
    return {
      success: true,
      views: Math.max(0, Number(row.views) || 0),
      countries: Array.isArray(row.countries) ? row.countries : [],
      lastViewedAt: row.last_viewed_at ?? null,
    };
  } catch (e) {
    console.warn("[customer-portal-stats] failed:", e);
    return unreadable;
  }
}

/**
 * Owner-side read of the mini-site view counter. Never increments.
 * Returns the same shape the manager's analytics tile expects.
 */
async function miniSiteStats(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const slug = String(body.slug ?? "").trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])?$/.test(slug)) {
    return err("Invalid slug", { code: 400 });
  }
  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return { success: true, views: 0, countries: [], lastViewedAt: null };
  }
  try {
    const rpcUrl = new URL(
      "/rest/v1/rpc/minisite_get_view_stats",
      SUPABASE_URL,
    );
    const resp = await fetch(rpcUrl.toString(), {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_slug: slug }),
    });
    if (!resp.ok) {
      return { success: true, views: 0, countries: [], lastViewedAt: null };
    }
    const rows = (await resp.json()) as Array<{
      views?: number;
      countries?: string[];
      last_viewed_at?: string | null;
    }>;
    const row = rows?.[0];
    return {
      success: true,
      views: Math.max(0, Number(row?.views) || 0),
      countries: Array.isArray(row?.countries) ? row!.countries : [],
      lastViewedAt: row?.last_viewed_at ?? null,
    };
  } catch (e) {
    console.warn("[mini-site-stats] failed:", e);
    return { success: true, views: 0, countries: [], lastViewedAt: null };
  }
}

/**
 * Owner-side authoritative snapshot for publication.
 *
 * The published snapshot is the member's OFFLINE fallback. It must therefore be
 * built from the SAME authoritative rows the live member path reads — otherwise
 * the two views of one station contradict each other (the reported bug: the
 * published copy held a stale `state.pmsPrice` while the live config had been
 * updated, so the grant link showed 214.03/217.86 while the owner's app and the
 * live member payload showed 220.08/224.95).
 *
 * Built with an owner identity: `allowedTabs: []` resolves to the full role
 * default set, so the published copy carries every section the owner can see.
 * Only the specific station rows are returned — no credentials, no RLS secret.
 */
/** Writes or removes one of the files that visitors may read. */
async function putSharedFile(
  url: string,
  key: string,
  path: string,
  text: string | null,
): Promise<void> {
  const res = await fetch(`${url}/storage/v1/object/fuelpro-files/${path}`, {
    method: text === null ? "DELETE" : "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(text !== null && {
        "Content-Type": "application/json",
        "x-upsert": "true",
        "cache-control": "max-age=60",
      }),
    },
    ...(text !== null && { body: text }),
  });
  // Removing what is not there is what was asked for.
  if (!res.ok && !(text === null && [400, 404].includes(res.status)))
    throw new Error(`storage answered ${res.status}`);
}

/**
 * Puts the station's public page online, or takes it offline.
 *
 * The storage rules let an owner add a page, but not replace or remove it, so
 * the browser could neither change a page that was online nor take it off.
 * Here the same is checked as in those rules: the caller owns the station, and
 * the address belongs to them or to nobody.
 */
export async function miniSitePut(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key)
    return err("The page service is not set up.", { code: 503 });
  const slug = String(body.slug ?? "");
  const caller = String(body.authenticatedUserId ?? "").trim();
  const stationId = String(body.stationId ?? "").trim();
  if (!/^[a-z0-9]([a-z0-9-]{1,58}[a-z0-9])?$/.test(slug))
    return err("That address is not allowed.", { code: 400 });
  const doc = body.remove === true ? null : body.doc;
  if (doc !== null && (typeof doc !== "object" || Array.isArray(doc)))
    return err("The page is missing.", { code: 400 });
  const text = doc === null ? null : JSON.stringify({ ...doc, slug });
  if (text && text.length > 400_000)
    return err("The page is too big.", { code: 413 });
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const read = async (path: string) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers });
    if (!res.ok) throw new Error(`database answered ${res.status}`);
    return (await res.json()) as Array<{ owner_id?: string }>;
  };
  try {
    const [station] = await read(
      `stations?select=owner_id&id=eq.${encodeURIComponent(stationId)}&limit=1`,
    );
    if (!caller || station?.owner_id !== caller)
      return err("Only the owner of the station can change its page.", {
        code: 403,
      });
    let [claim] = await read(
      `minisite_slug_claims?select=owner_id&slug=eq.${slug}&limit=1`,
    );
    if (!claim && text) {
      await fetch(`${url}/rest/v1/minisite_slug_claims`, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          Prefer: "resolution=ignore-duplicates",
        },
        body: JSON.stringify({ slug, owner_id: caller }),
      });
      // Read again: somebody else can have been first.
      [claim] = await read(
        `minisite_slug_claims?select=owner_id&slug=eq.${slug}&limit=1`,
      );
    }
    if (claim?.owner_id !== caller)
      return err("That address belongs to another station.", { code: 409 });
    await putSharedFile(url, key, `mini-site/${slug}/site.json`, text);
    return { success: true };
  } catch (e) {
    console.error("[mini-site-put] failed:", e);
    return err("The page could not be changed.", { code: 502 });
  }
}

/** A member's pass: who it is for and until when, signed by the server. */
function memberPass(codeId: string, stationId: string, key: string): string {
  const body = Buffer.from(
    JSON.stringify({ c: codeId, s: stationId, e: Date.now() + 12 * 3_600_000 }),
  ).toString("base64url");
  return `${body}.${signPass(body, key)}`;
}
const signPass = (body: string, key: string) =>
  createHmac("sha256", `fuelpro-member-pass:${key}`)
    .update(body)
    .digest("base64url");
function readPass(
  pass: string,
  key: string,
): { codeId: string; stationId: string } | null {
  const [body, mark = ""] = pass.split(".");
  const right = Buffer.from(signPass(body || "", key));
  const given = Buffer.from(mark);
  if (right.length !== given.length || !timingSafeEqual(right, given))
    return null;
  try {
    const d = JSON.parse(Buffer.from(body, "base64url").toString());
    return Number(d.e) > Date.now()
      ? { codeId: String(d.c), stationId: String(d.s) }
      : null;
  } catch {
    return null;
  }
}

/**
 * Who a name and password, or the pass given for them, belongs to. A sign-in
 * that was switched off stops at once.
 */
async function memberOf(
  body: Record<string, unknown>,
  url: string,
  key: string,
): Promise<{ grant: GrantIdentity; pass: string } | null> {
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  let codeId = "";
  let stationId = String(body.stationId ?? "").trim();
  if (body.pass) {
    const ok = readPass(String(body.pass), key);
    if (!ok) return null;
    ({ codeId, stationId } = ok);
  } else {
    const res = await fetch(`${url}/rest/v1/rpc/verify_access_code`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        p_station_id: stationId,
        p_username: String(body.username ?? ""),
        p_password: String(body.password ?? ""),
      }),
    });
    const found = res.ok
      ? ((await res.json()) as { accessCodeId?: string } | null)
      : null;
    if (!found?.accessCodeId) return null;
    codeId = found.accessCodeId;
  }
  const res = await fetch(
    `${url}/rest/v1/station_access_codes?select=*&id=eq.${encodeURIComponent(codeId)}&station_id=eq.${encodeURIComponent(stationId)}&enabled=eq.true&limit=1`,
    { headers },
  );
  if (!res.ok) throw new Error(`database answered ${res.status}`);
  const [code] = (await res.json()) as Array<Record<string, unknown>>;
  if (!code) return null;
  const { tabsOf } =
    await import("../../../react-app/lib/member-portal-tabs.js");
  const mode = ["read", "edit", "full"].includes(String(code.access_mode))
    ? (code.access_mode as "read" | "edit" | "full")
    : "read";
  return {
    grant: {
      grantId: codeId,
      stationId,
      ownerId: String(code.owner_id ?? ""),
      memberName: String(code.member_name ?? ""),
      memberRole: String(code.member_role ?? ""),
      readOnly: mode === "read",
      accessMode: mode,
      allowedTabs: tabsOf(code.allowed_tabs, code.scope_tabs),
      scopeCapabilities: Array.isArray(code.scope_capabilities)
        ? code.scope_capabilities.map(String)
        : [],
      expiresAt: null,
      source: "table",
    },
    // A signed pass runs out, so each answer carries a new one.
    pass: memberPass(codeId, stationId, key),
  };
}

/**
 * The figures of a station for somebody who signs in with a name and password.
 *
 * They used to read a copy in a file that anyone could open who knew the
 * station's id, with pay and customer debts in it. Now the name and password
 * are checked here first, and every time after that a pass that runs out.
 */
export async function memberData(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) return err("The service is not set up.", { code: 503 });
  try {
    const who = await memberOf(body, url, key);
    if (!who) return err("Sign in again.", { code: 401, reason: "signed_out" });
    const { buildStationSnapshotForGrant } =
      await import("./station-snapshot-for-grant.js");
    const snapshot = await buildStationSnapshotForGrant(who.grant, url, key);
    return { success: true, snapshot, pass: who.pass };
  } catch (e) {
    console.error("[member-data] failed:", e);
    return err("The figures could not be loaded.", { code: 502 });
  }
}

/**
 * Somebody in Station Access asks for a change. It waits for the station; see
 * `change-asks.ts`.
 */
export async function memberAsk(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) return err("The service is not set up.", { code: 503 });
  try {
    const { resolveGrantForAccess } =
      await import("./station-snapshot-for-grant.js");
    const grant = body.pass
      ? (await memberOf({ pass: body.pass }, url, key))?.grant
      : body.code
        ? (
            await resolveGrantForAccess(
              String(body.code),
              url,
              key,
              String(body.grantId ?? ""),
            )
          ).grant
        : null;
    if (!grant)
      return err("Sign in again.", { code: 401, reason: "signed_out" });
    const { resolveAccessMode, resolveCapabilities } =
      await import("../../../react-app/lib/access-mode.js");
    const { resolveVisibleTabIds } =
      await import("../../../react-app/lib/member-portal-tabs.js");
    const caps = resolveCapabilities(
      resolveAccessMode({ accessMode: grant.accessMode }),
      { tabs: [], capabilities: (grant.scopeCapabilities || []) as never },
    );
    if (!caps.includes("suggest") && !caps.includes("edit"))
      return err("You can look, but not ask for changes.", { code: 403 });
    const { saveAsk } = await import("./change-asks.js");
    const r = await saveAsk(
      {
        ownerId: grant.ownerId,
        stationId: grant.stationId,
        by: grant.grantId,
        name: grant.memberName,
        from: "access",
        tabs: resolveVisibleTabIds({
          accessMode: grant.accessMode,
          memberRole: grant.memberRole,
          allowedTabs: grant.allowedTabs,
          scopeCapabilities: (grant.scopeCapabilities || []) as never,
        }),
      },
      body.kind,
      body.data,
      url,
      key,
    );
    return "error" in r
      ? err(r.error, { code: r.code })
      : { success: true, request: r.request };
  } catch (e) {
    console.error("[member-ask] failed:", e);
    return err("It was not sent. Try again.", { code: 502 });
  }
}

/** What an API key may read, and where that is in the station's figures. */
const API_PARTS: Record<string, { tabs: string[]; fields: string[] }> = {
  prices: { tabs: ["fueltypes"], fields: ["fuelPrices"] },
  sales: { tabs: ["sales", "pos"], fields: ["recentSales", "salesKpis"] },
  deliveries: { tabs: ["offloading", "delivery"], fields: ["offloading"] },
  expenses: { tabs: ["expenses"], fields: ["expenses"] },
  credit: { tabs: ["credit"], fields: ["creditAccounts"] },
  invoices: { tabs: ["invoice"], fields: ["invoices"] },
  customers: { tabs: ["customers"], fields: ["customers"] },
  payments: { tabs: ["mpesa"], fields: ["payments"] },
  suppliers: { tabs: ["suppliers"], fields: ["purchases"] },
  maintenance: { tabs: ["maintenance"], fields: ["maintenance"] },
};

/**
 * Reads a station's figures with a key that the owner made in Integration Hub.
 * Only a hash of the key is saved, so it is compared as a hash.
 */
export async function apiRead(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !service) return err("The service is not set up.", { code: 503 });
  const no = err("This key is not valid.", { code: 401 });
  const m = /^fpk_([0-9a-f]{32})_[A-Za-z0-9]{32}$/.exec(
    String(body.apiKey ?? ""),
  );
  if (!m) return no;
  const stationId = m[1].replace(
    /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
    "$1-$2-$3-$4-$5",
  );
  const headers = { apikey: service, Authorization: `Bearer ${service}` };
  const read = async (path: string) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers });
    if (!res.ok) throw new Error(`database answered ${res.status}`);
    return (await res.json()) as Array<Record<string, unknown>>;
  };
  try {
    const [station] = await read(
      `stations?select=owner_id,name&id=eq.${stationId}&limit=1`,
    );
    if (!station?.owner_id) return no;
    const ownerId = String(station.owner_id);
    const { buildStationSnapshotForGrant, decodeStored } =
      await import("./station-snapshot-for-grant.js");
    const [row] = await read(
      `app_kv?select=data&id=eq.${encodeURIComponent(`integration_apikeys__${ownerId}__${stationId}`)}&owner_id=eq.${ownerId}&limit=1`,
    );
    const keys = decodeStored(row?.data);
    const given = createHash("sha256").update(m[0]).digest();
    const found = (Array.isArray(keys) ? keys : []).find((k) => {
      const saved = Buffer.from(String(k?.hash ?? ""), "hex");
      return saved.length === given.length && timingSafeEqual(saved, given);
    }) as
      | { on?: boolean; expires?: string; parts?: string[]; name?: string }
      | undefined;
    if (!found || found.on === false) return no;
    if (found.expires && new Date(found.expires).getTime() < Date.now())
      return err("This key has run out.", { code: 401 });
    const parts = (found.parts || []).filter((p) => API_PARTS[p]);
    const snapshot = (await buildStationSnapshotForGrant(
      {
        grantId: "api",
        stationId,
        ownerId,
        memberName: String(found.name || "API key"),
        memberRole: "API",
        readOnly: true,
        accessMode: "read",
        allowedTabs: ["dashboard", ...parts.flatMap((p) => API_PARTS[p].tabs)],
        expiresAt: null,
        source: "table",
      },
      url,
      service,
    )) as unknown as Record<string, unknown>;
    return {
      success: true,
      station: station.name,
      currency: snapshot.currency,
      at: new Date().toISOString(),
      // Only what the key names: some figures come with every snapshot.
      data: Object.fromEntries(
        parts
          .flatMap((p) => API_PARTS[p].fields)
          .map((f) => [f, snapshot[f] ?? []]),
      ),
    };
  } catch (e) {
    console.error("[api-read] failed:", e);
    return err("The figures could not be read.", { code: 502 });
  }
}

/** Takes away the open copy that older versions of the app made. */
export async function removeOpenCopy(
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const stationId = String(body.stationId ?? "").trim();
  const caller = String(body.authenticatedUserId ?? "").trim();
  if (!url || !key) return err("The service is not set up.", { code: 503 });
  if (!/^[0-9a-f-]{36}$/i.test(stationId))
    return err("A station is required.", { code: 400 });
  try {
    const res = await fetch(
      `${url}/rest/v1/stations?select=owner_id&id=eq.${stationId}&limit=1`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    const [station] = res.ok
      ? ((await res.json()) as Array<{ owner_id?: string }>)
      : [];
    if (!caller || station?.owner_id !== caller)
      return err("Only the owner of the station can do this.", { code: 403 });
    await putSharedFile(
      url,
      key,
      `station-snapshots/${stationId}/snapshot.json`,
      null,
    );
    return { success: true };
  } catch (e) {
    console.error("[open-copy-remove] failed:", e);
    return err("The copy could not be removed.", { code: 502 });
  }
}

export async function dispatchIntegration(
  action: string,
  body: Record<string, unknown>,
): Promise<IntegrationResult> {
  switch (action) {
    case "ping":
      return {
        success: true,
        service: "fuelpro-integrations",
        time: new Date().toISOString(),
      };
    case "mpesa-connection-test":
      return mpesaConnectionTest(body as never);
    case "mpesa-stk-push":
      return mpesaStkPush(body as never);
    case "mpesa-query":
      return mpesaStkQuery(body as never);
    case "kopokopo-pull":
      return kopokopoPull(body as never);
    case "payhero-stk-push":
      return payheroStkPush(body as never);
    case "payhero-status":
      return payheroStatus(body as never);
    case "payhero-channels":
      return payheroChannels(body as never);
    case "payhero-wallet":
      return payheroWallet(body as never);
    case "company-grant-redeem":
      return companyGrantRedeem(body);
    case "company-grant-data":
      return companyGrantData(body);
    case "api-read":
      return apiRead(body);
    case "member-ask":
      return memberAsk(body);
    case "member-data":
      return memberData(body);
    case "open-copy-remove":
      return removeOpenCopy(body);
    case "mini-site-put":
      return miniSitePut(body);
    case "mini-site-view":
      return miniSiteView(body);
    case "mini-site-stats":
      return miniSiteStats(body);
    case "customer-portal-view":
      return customerPortalRecordView(body);
    case "customer-portal-stats":
      return customerPortalViewStats(body);
    case "sms-send":
      return sendSms(body as never);
    case "email-send":
      return sendEmail(body as never);
    case "whatsapp-send":
      return sendWhatsApp(body as never);
    case "webhook-fire":
      return fireWebhook(body as never);
    case "kra-etims-init":
      return kraEtimsInit(body.creds as never);
    case "kra-etims-invoice":
      return kraEtimsInvoice(body as never);
    default:
      return err(`Unknown integration action: ${action}`);
  }
}

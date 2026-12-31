import { supabaseAdmin } from "./supabase-admin.js";

export function mpesaBaseUrl(): string {
  return (process.env.MPESA_ENVIRONMENT || "production").toLowerCase() ===
    "sandbox"
    ? "https://sandbox.safaricom.co.ke"
    : "https://api.safaricom.co.ke";
}

export function mpesaConfig() {
  const consumerKey = process.env.MPESA_CONSUMER_KEY || "";
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET || "";
  const passkey = process.env.MPESA_PASSKEY || "";
  const shortcode = process.env.MPESA_SHORTCODE || "";
  const callbackUrl = process.env.MPESA_CALLBACK_URL || "";
  if (!consumerKey || !consumerSecret || !passkey || !shortcode || !callbackUrl)
    throw new Error("M-Pesa server credentials are incomplete");
  return { consumerKey, consumerSecret, passkey, shortcode, callbackUrl };
}

export async function mpesaToken(): Promise<string> {
  const c = mpesaConfig();
  const auth = Buffer.from(`${c.consumerKey}:${c.consumerSecret}`).toString(
    "base64",
  );
  const res = await fetch(
    `${mpesaBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${auth}` } },
  );
  if (!res.ok) throw new Error(`M-Pesa OAuth failed (${res.status})`);
  const body: any = await res.json();
  if (!body.access_token)
    throw new Error("M-Pesa OAuth returned no access token");
  return body.access_token;
}

export function mpesaTimestamp(date = new Date()): string {
  // Safaricom works in Kenyan time (UTC+3, no daylight saving); servers in UTC.
  return new Date(date.getTime() + 3 * 3600_000)
    .toISOString()
    .replace(/\D/g, "")
    .slice(0, 14);
}

export function mpesaPassword(timestamp: string): string {
  const c = mpesaConfig();
  return Buffer.from(`${c.shortcode}${c.passkey}${timestamp}`).toString(
    "base64",
  );
}

export type StkOutcome = "paid" | "not_paid" | "unknown";

/**
 * Ask Safaricom directly how an STK push ended. The callback URL is public and
 * unsigned, so its body alone is not evidence that money arrived.
 *
 * "unknown" covers an unreachable API and a request Safaricom is still
 * processing; neither may be read as a result.
 */
export async function verifyStkPayment(
  checkoutRequestId: string,
): Promise<{ outcome: StkOutcome; remote: any }> {
  try {
    const token = await mpesaToken();
    const timestamp = mpesaTimestamp();
    const res = await fetch(`${mpesaBaseUrl()}/mpesa/stkpushquery/v1/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        BusinessShortCode: mpesaConfig().shortcode,
        Password: mpesaPassword(timestamp),
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const remote: any = await res.json();
    const code = remote?.ResultCode == null ? "" : String(remote.ResultCode);
    // 4999 is Safaricom's "still under processing".
    if (!res.ok || String(remote?.ResponseCode) !== "0" || !code)
      return { outcome: "unknown", remote };
    if (code === "0") return { outcome: "paid", remote };
    return { outcome: code === "4999" ? "unknown" : "not_paid", remote };
  } catch {
    return { outcome: "unknown", remote: null };
  }
}

export function normalizeKenyanPhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (/^2547\d{8}$/.test(digits) || /^2541\d{8}$/.test(digits)) return digits;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  if (/^07\d{8}$/.test(digits) || /^01\d{8}$/.test(digits))
    return `254${digits.slice(1)}`;
  throw new Error("Phone must be a valid Kenyan mobile number");
}

export function callbackMetadata(items: any[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const item of items || []) if (item?.Name) out[item.Name] = item.Value;
  return out;
}

export async function auditServer(
  stationId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  newValues: any,
) {
  if (!supabaseAdmin) return;
  await supabaseAdmin.from("immutable_audit_log").insert({
    station_id: stationId,
    user_id: null,
    action,
    entity_type: entityType,
    entity_id: entityId,
    new_values: newValues,
  });
}

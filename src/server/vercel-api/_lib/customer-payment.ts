/**
 * A customer pays from their own page. The request goes through the station's
 * own M-PESA gateway, so the money lands in the station's till or paybill. What
 * came in is then put before the station to approve, like every change that
 * starts outside the main app.
 */
import { saveAsk } from "./change-asks.js";
import {
  mpesaStkPush,
  payheroStkPush,
  type DarajaCreds,
  type IntegrationResult,
  type PayheroCreds,
} from "./integrations-core.js";
import {
  findPaymentByKey,
  linkPayment,
  releasePayment,
  reservePayment,
  settlePayment,
} from "./payment-ledger.js";
import { askPayhero, askSafaricom, stationSetting } from "./station-gateway.js";
import { supabaseAdmin } from "./supabase-admin.js";

type Gateway =
  | { provider: "mpesa"; creds: DarajaCreds & { accountReference?: string } }
  | { provider: "payhero"; creds: PayheroCreds };

/** The live gateway of a station. Safaricom's practice system is not one. */
export async function liveGateway(stationId: string): Promise<Gateway | null> {
  const [mpesa, payhero] = await Promise.all([
    stationSetting<DarajaCreds & { enabled?: boolean }>(
      stationId,
      "mpesa_config",
    ),
    stationSetting<PayheroCreds & { enabled?: boolean }>(
      stationId,
      "payhero_config",
    ),
  ]);
  if (
    mpesa?.enabled &&
    mpesa.environment === "production" &&
    mpesa.consumerKey &&
    mpesa.consumerSecret &&
    mpesa.passkey &&
    mpesa.shortcode
  )
    return { provider: "mpesa", creds: mpesa };
  if (
    payhero?.enabled &&
    payhero.apiUsername &&
    payhero.apiPassword &&
    payhero.channelId
  )
    return { provider: "payhero", creds: payhero };
  return null;
}

export async function askCustomerToPay(input: {
  ownerId: string;
  stationId: string;
  token: string;
  accountId: string;
  customer: string;
  amount: number;
  phone: string;
  key: string;
}): Promise<
  { transactionId: string } | { reason: string; status: number; say?: string }
> {
  const gateway = await liveGateway(input.stationId);
  if (!gateway) return { reason: "payment_not_configured", status: 409 };
  const before = await findPaymentByKey(input.stationId, input.key);
  if (before) return { transactionId: String(before.id) };
  const body = {
    stationId: input.stationId,
    amount: input.amount,
    phoneNumber: input.phone,
    idempotencyKey: input.key,
    source: "customer_page",
    accountReference: input.customer.replace(/[^\w ]/g, "").slice(0, 12),
  };
  const held = await reservePayment({
    provider: gateway.provider,
    body,
    userId: "",
    meta: {
      site_token: input.token,
      account_id: input.accountId,
      customer: input.customer,
      owner_id: input.ownerId,
    },
  });
  // Without a row nobody would learn that the customer paid.
  if (!held.id) return { reason: "payment_record_failed", status: 503 };
  const sent: IntegrationResult =
    gateway.provider === "mpesa"
      ? await mpesaStkPush({
          creds: gateway.creds,
          ...body,
          transactionDesc: "Account",
        })
      : await payheroStkPush({
          creds: gateway.creds,
          ...body,
          customerName: input.customer,
        });
  const reference = String(
    sent.reference || sent.checkout_request_id || "",
  ).trim();
  if (sent.success && reference) {
    await linkPayment(held.id, {
      reference,
      checkoutRequestId: String(sent.checkout_request_id || ""),
      merchantRequestId: String(sent.merchant_request_id || ""),
    });
    return { transactionId: held.id };
  }
  if (!sent.uncertain)
    await releasePayment(held.id, String(sent.error || "refused"));
  return {
    reason: sent.uncertain ? "payment_uncertain" : "stk_push_failed",
    status: 502,
    say: String(sent.error || ""),
  };
}

export async function customerPaymentStatus(
  transactionId: string,
  token: string,
): Promise<{ status: string; receipt?: string } | null> {
  if (!supabaseAdmin || !/^[0-9a-f-]{36}$/i.test(transactionId)) return null;
  const read = async () =>
    (
      await supabaseAdmin!
        .from("payment_transactions")
        .select("*")
        .eq("id", transactionId)
        .maybeSingle()
    ).data;
  const tx = await read();
  if (!tx || tx.metadata?.site_token !== token) return null;
  const reference = String(tx.provider_reference || "");
  if (tx.status === "pending" && !reference.startsWith("request:")) {
    const stationId = String(tx.station_id);
    if (tx.provider === "payhero") {
      const r = await askPayhero(stationId, reference);
      await settlePayment({
        stationId,
        reference,
        outcome: r.outcome,
        receipt: r.receipt,
        resultDescription: r.why,
      });
    } else {
      const r = await askSafaricom(stationId, String(tx.checkout_request_id));
      await settlePayment({
        stationId,
        reference: String(tx.checkout_request_id),
        outcome:
          r === "paid" ? "paid" : r === "not_paid" ? "failed" : "pending",
      });
    }
  }
  const now = await read();
  if (now?.status === "confirmed") await tellStation(transactionId);
  return {
    status: String(now?.status || "pending"),
    ...(now?.mpesa_receipt && { receipt: String(now.mpesa_receipt) }),
  };
}

/** Puts a confirmed payment of a customer before the station, once. */
export async function tellStation(transactionId: string): Promise<void> {
  if (!supabaseAdmin) return;
  const { data: tx } = await supabaseAdmin
    .from("payment_transactions")
    .select("*")
    .eq("id", transactionId)
    .maybeSingle();
  const m = tx?.metadata || {};
  if (tx?.status !== "confirmed" || m.source !== "customer_page" || m.told)
    return;
  const { data: mine } = await supabaseAdmin
    .from("payment_transactions")
    .update({ metadata: { ...m, told: new Date().toISOString() } })
    .eq("id", transactionId)
    .is("metadata->>told", null)
    .select("id")
    .maybeSingle();
  if (!mine) return;
  const r = await saveAsk(
    {
      ownerId: String(m.owner_id),
      stationId: String(tx.station_id),
      by: `payment:${transactionId}`,
      name: String(m.customer || "A customer"),
      from: "partner",
      about: { kind: "customer", id: String(m.account_id || "") },
      tabs: ["credit"],
      minutes: 1440,
    },
    "payment",
    {
      customer: String(m.customer || "A customer"),
      amount: Number(tx.amount),
      method: "M-PESA",
      code: String(tx.mpesa_receipt || "confirmed by M-PESA"),
    },
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "",
    process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  ).catch((e) => ({ error: (e as Error).message }));
  // Not said, so the next look at this payment tries again.
  if ("error" in r)
    await supabaseAdmin
      .from("payment_transactions")
      .update({ metadata: m })
      .eq("id", transactionId);
}

/**
 * Ledger rows for payments sent through the integration dispatcher.
 *
 * Both gateways work the same way: a request is recorded as pending, and only
 * the provider's own answer to an authenticated status check settles it.
 */
import { supabaseAdmin } from "./supabase-admin.js";

export type PaymentOutcome = "paid" | "failed" | "pending";

const text = (v: unknown) => String(v ?? "").trim();

/** A payment already requested with this key, so it is never sent twice. */
export async function findPaymentByKey(stationId: string, key: string) {
  if (!supabaseAdmin || !stationId || !key) return null;
  const { data } = await supabaseAdmin
    .from("payment_transactions")
    .select("*")
    .eq("station_id", stationId)
    .eq("idempotency_key", key)
    .maybeSingle();
  return data;
}

interface Requested {
  provider: "mpesa" | "payhero";
  body: Record<string, any>;
  userId: string;
  /** Whatever the page that asked needs to find it again. */
  meta?: Record<string, unknown>;
}

/**
 * Write the request down before it is sent. Two taps at the same moment both
 * find nothing to repeat, but only one of them can write the row, so the
 * customer is asked once.
 *
 * `taken`: somebody else holds the key. `id` is null when the ledger could not
 * be written for another reason; the payment may still go on.
 */
export async function reservePayment(
  input: Requested,
): Promise<{ id: string | null; taken?: boolean; problem?: string }> {
  if (!supabaseAdmin)
    return { id: null, problem: "Payment ledger unavailable" };
  const { body } = input;
  const key = text(body.idempotencyKey) || crypto.randomUUID();
  const { data, error } = await supabaseAdmin
    .from("payment_transactions")
    .insert({
      station_id: text(body.stationId),
      ledger_sale_id: body.saleId || null,
      shift_id: body.shiftId || null,
      provider: input.provider,
      provider_reference: `request:${crypto.randomUUID()}`,
      payment_method: "mpesa",
      amount: Math.round(Number(body.amount)),
      currency: "KES",
      status: "pending",
      customer_phone: text(body.phoneNumber),
      idempotency_key: key,
      metadata: {
        account_reference: body.accountReference || null,
        requested_by: input.userId || null,
        source: text(body.source) || null,
        ...(input.meta || {}),
      },
    })
    .select("id")
    .single();
  if (!error) return { id: String(data.id) };
  return {
    id: null,
    taken: error.code === "23505",
    problem: error.message,
  };
}

/** The provider took the request: keep its numbers, to ask for the result. */
export async function linkPayment(
  id: string,
  refs: {
    reference: string;
    checkoutRequestId?: string;
    merchantRequestId?: string;
  },
): Promise<string | null> {
  if (!supabaseAdmin) return "Payment ledger unavailable";
  const { error } = await supabaseAdmin
    .from("payment_transactions")
    .update({
      provider_reference: refs.reference,
      checkout_request_id: refs.checkoutRequestId || refs.reference,
      merchant_request_id: refs.merchantRequestId || null,
    })
    .eq("id", id);
  return error ? error.message : null;
}

/** It was refused, so nobody was asked: the same key may be used again. */
export async function releasePayment(id: string, why: string): Promise<void> {
  if (!supabaseAdmin) return;
  await supabaseAdmin
    .from("payment_transactions")
    .update({
      status: "failed",
      idempotency_key: null,
      result_description: why.slice(0, 300),
    })
    .eq("id", id);
}

/**
 * Apply the provider's answer. Returns the M-PESA receipt when known.
 * A forged "failed" callback can precede the real result, so a payment the
 * provider confirms is settled from "failed" as well as from "pending".
 */
export async function settlePayment(input: {
  stationId: string;
  reference: string;
  outcome: PaymentOutcome;
  receipt?: string;
  resultCode?: string;
  resultDescription?: string;
}): Promise<{ receipt?: string }> {
  if (!supabaseAdmin || !input.stationId || !input.reference) return {};
  const find = (column: string) =>
    supabaseAdmin!
      .from("payment_transactions")
      .select("id,status,mpesa_receipt,metadata")
      .eq("station_id", input.stationId)
      .eq(column, input.reference)
      .maybeSingle();
  const row =
    (await find("checkout_request_id")).data ||
    (await find("provider_reference")).data;
  if (!row) return { receipt: input.receipt };
  const receipt = row.mpesa_receipt || input.receipt;
  const open =
    input.outcome === "paid"
      ? ["pending", "failed"]
      : input.outcome === "failed"
        ? ["pending"]
        : [];
  // A flagged wrong amount needs a person, not an automatic settlement.
  if (!open.includes(String(row.status)) || row.metadata?.amount_mismatch)
    return { receipt };
  const { error } = await supabaseAdmin
    .from("payment_transactions")
    .update({
      status: input.outcome === "paid" ? "confirmed" : "failed",
      result_code: input.resultCode ?? null,
      result_description: input.resultDescription ?? null,
      confirmed_at: input.outcome === "paid" ? new Date().toISOString() : null,
      ...(receipt ? { mpesa_receipt: receipt } : {}),
    })
    .eq("id", row.id)
    .in("status", open);
  if (error) console.warn("[payment-ledger] settle failed:", error.message);
  return { receipt };
}

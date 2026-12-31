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

export async function recordPendingPayment(input: {
  provider: "mpesa" | "payhero";
  body: Record<string, any>;
  reference: string;
  checkoutRequestId?: string;
  merchantRequestId?: string;
  userId: string;
}): Promise<string | null> {
  if (!supabaseAdmin) return "Payment ledger unavailable";
  const { body, reference } = input;
  const { error } = await supabaseAdmin.from("payment_transactions").insert({
    station_id: text(body.stationId),
    ledger_sale_id: body.saleId || null,
    shift_id: body.shiftId || null,
    provider: input.provider,
    provider_reference: reference,
    checkout_request_id: input.checkoutRequestId || reference,
    merchant_request_id: input.merchantRequestId || null,
    payment_method: input.provider,
    amount: Math.round(Number(body.amount)),
    currency: "KES",
    status: "pending",
    customer_phone: text(body.phoneNumber),
    idempotency_key: text(body.idempotencyKey) || reference,
    metadata: {
      external_reference: reference,
      account_reference: body.accountReference || null,
      requested_by: input.userId,
    },
  });
  return error ? error.message : null;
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

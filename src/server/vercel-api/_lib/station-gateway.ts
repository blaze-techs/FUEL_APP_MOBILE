/**
 * The result of a payment, asked with the keys of the station that requested
 * it. Callbacks are public, so their own word is not proof, and the app's keys
 * know nothing of a payment to a station's own till or paybill.
 */
import { verifyStkPayment, type StkOutcome } from "./mpesa.js";
import {
  mpesaStkQuery,
  payheroStatus,
  type DarajaCreds,
  type PayheroCreds,
} from "./integrations-core.js";
import type { PaymentOutcome } from "./payment-ledger.js";
import { decodeStored } from "./station-snapshot-for-grant.js";
import { supabaseAdmin } from "./supabase-admin.js";

/** A saved setting of a station, as its owner saved it. */
export async function stationSetting<T>(
  stationId: string,
  key: string,
): Promise<T | null> {
  if (!supabaseAdmin) return null;
  const { data: station } = await supabaseAdmin
    .from("stations")
    .select("owner_id")
    .eq("id", stationId)
    .maybeSingle();
  if (!station?.owner_id) return null;
  const { data } = await supabaseAdmin
    .from("app_kv")
    .select("data")
    .eq("id", `${key}__${station.owner_id}__${stationId}`)
    .maybeSingle();
  return (decodeStored(data?.data) as T) ?? null;
}

export async function askSafaricom(
  stationId: string,
  checkoutRequestId: string,
): Promise<StkOutcome> {
  const creds = await stationSetting<DarajaCreds>(
    stationId,
    "mpesa_config",
  ).catch(() => null);
  if (creds?.consumerKey && creds.environment === "production") {
    const r = await mpesaStkQuery({ creds, checkoutRequestId });
    if (r.outcome === "paid") return "paid";
    if (r.outcome === "failed") return "not_paid";
  }
  return (await verifyStkPayment(checkoutRequestId)).outcome;
}

export async function askPayhero(
  stationId: string,
  reference: string,
): Promise<{ outcome: PaymentOutcome; receipt?: string; why?: string }> {
  const creds = await stationSetting<PayheroCreds>(
    stationId,
    "payhero_config",
  ).catch(() => null);
  if (!creds?.apiUsername) return { outcome: "pending" };
  const r = await payheroStatus({ creds, reference });
  return {
    outcome: (r.outcome as PaymentOutcome) || "pending",
    receipt: r.receipt ? String(r.receipt) : undefined,
    why: r.result_desc ? String(r.result_desc) : undefined,
  };
}

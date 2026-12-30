import {
  authenticate,
  errorResponse,
  json,
  requirePermission,
} from "../_lib/authz.js";
import { auditServer, verifyStkPayment } from "../_lib/mpesa.js";
import { supabaseAdmin } from "../_lib/supabase-admin.js";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!supabaseAdmin)
      throw Object.assign(new Error("Server unavailable"), { status: 500 });
    const ctx = await authenticate(request);
    const body: any = await request.json();
    const checkout = String(body.checkoutRequestId || "");
    if (!checkout)
      throw Object.assign(new Error("checkoutRequestId required"), {
        status: 400,
      });
    const { data: tx, error } = await supabaseAdmin
      .from("payment_transactions")
      .select("*")
      .eq("checkout_request_id", checkout)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!tx)
      throw Object.assign(new Error("Transaction not found"), { status: 404 });
    await requirePermission(ctx, tx.station_id, "payment.create");

    if (tx.status !== "pending") {
      return json({ success: true, localTransaction: tx });
    }

    const { outcome, remote } = await verifyStkPayment(checkout);
    // Settle a payment whose callback was lost or could not be verified when it
    // arrived. A flagged wrong amount still needs a person.
    if (outcome === "paid" && !tx.metadata?.amount_mismatch) {
      const { data: settled, error: settleError } = await supabaseAdmin
        .from("payment_transactions")
        .update({
          status: "confirmed",
          result_code: "0",
          result_description: String(remote?.ResultDesc || ""),
          confirmed_at: new Date().toISOString(),
          metadata: { ...(tx.metadata || {}), safaricom_check: "paid" },
        })
        .eq("id", tx.id)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();
      if (settleError) throw new Error(settleError.message);
      if (settled) {
        await auditServer(
          tx.station_id,
          "mpesa.status.confirmed",
          "payment_transaction",
          tx.id,
          { checkout_request_id: checkout },
        );
        return json({ success: true, localTransaction: settled, remote });
      }
    }
    return json({ success: true, localTransaction: tx, remote });
  } catch (e) {
    return errorResponse(e);
  }
}

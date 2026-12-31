import {
  authenticate,
  errorResponse,
  json,
  requirePermission,
} from "../_lib/authz.js";
import { supabaseAdmin } from "../_lib/supabase-admin.js";
import {
  mpesaBaseUrl,
  mpesaConfig,
  mpesaPassword,
  mpesaTimestamp,
  mpesaToken,
  normalizeKenyanPhone,
} from "../_lib/mpesa.js";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!supabaseAdmin)
      throw Object.assign(new Error("Server unavailable"), { status: 500 });
    const ctx = await authenticate(request);
    const body: any = await request.json();
    const stationId = String(body.stationId || "");
    if (!stationId)
      throw Object.assign(new Error("stationId required"), { status: 400 });
    await requirePermission(ctx, stationId, "payment.create");

    const amount = Math.round(Number(body.amount));
    if (!Number.isFinite(amount) || amount < 1)
      throw Object.assign(new Error("amount must be at least KES 1"), {
        status: 400,
      });
    const phone = normalizeKenyanPhone(body.phoneNumber);
    const accountReference = String(body.accountReference || "FuelPro").slice(
      0,
      12,
    );
    const description = String(body.description || "Fuel purchase").slice(
      0,
      13,
    );
    const idempotencyKey = String(body.idempotencyKey || crypto.randomUUID());

    const { data: existing } = await supabaseAdmin
      .from("payment_transactions")
      .select("*")
      .eq("station_id", stationId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existing)
      return json({
        success: true,
        duplicate: true,
        checkoutRequestId: existing.checkout_request_id,
        transactionId: existing.id,
      });

    // Reserve the key first. Two taps can both pass the check above, but only
    // one can insert, so the customer is prompted once.
    const { data: tx, error } = await supabaseAdmin
      .from("payment_transactions")
      .insert({
        station_id: stationId,
        ledger_sale_id: body.saleId || null,
        shift_id: body.shiftId || null,
        provider: "mpesa",
        provider_reference: `request:${crypto.randomUUID()}`,
        payment_method: "mpesa",
        amount,
        currency: "KES",
        status: "pending",
        customer_phone: phone,
        idempotency_key: idempotencyKey,
        metadata: {
          account_reference: accountReference,
          requested_by: ctx.userId,
        },
      })
      .select("*")
      .single();
    if (error) throw Object.assign(new Error(error.message), { status: 409 });

    let daraja: any;
    try {
      daraja = await sendStkPush({
        phone,
        amount,
        accountReference,
        description,
      });
    } catch (e) {
      if ((e as { uncertain?: boolean }).uncertain) throw e;
      await supabaseAdmin
        .from("payment_transactions")
        .update({
          status: "failed",
          // Release the key so the cashier can try again.
          idempotency_key: null,
          result_description: (e as Error).message,
        })
        .eq("id", tx.id);
      throw e;
    }

    const providerRef = daraja.CheckoutRequestID;
    const { error: linkError } = await supabaseAdmin
      .from("payment_transactions")
      .update({
        provider_reference: providerRef,
        checkout_request_id: providerRef,
        merchant_request_id: daraja.MerchantRequestID,
      })
      .eq("id", tx.id);
    if (linkError) throw new Error(linkError.message);

    return json({
      success: true,
      transactionId: tx.id,
      checkoutRequestId: providerRef,
      merchantRequestId: daraja.MerchantRequestID,
      responseDescription: daraja.ResponseDescription,
      customerMessage: daraja.CustomerMessage,
    });
  } catch (e) {
    return errorResponse(e);
  }
}

async function sendStkPush({
  phone,
  amount,
  accountReference,
  description,
}: {
  phone: string;
  amount: number;
  accountReference: string;
  description: string;
}): Promise<any> {
  const token = await mpesaToken();
  const c = mpesaConfig();
  const timestamp = mpesaTimestamp();
  const response = await fetch(
    `${mpesaBaseUrl()}/mpesa/stkpush/v1/processrequest`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        BusinessShortCode: c.shortcode,
        Password: mpesaPassword(timestamp),
        Timestamp: timestamp,
        TransactionType: "CustomerPayBillOnline",
        Amount: amount,
        PartyA: phone,
        PartyB: c.shortcode,
        PhoneNumber: phone,
        CallBackURL: c.callbackUrl,
        AccountReference: accountReference,
        TransactionDesc: description,
      }),
    },
  ).catch(() => {
    // The request may have reached Safaricom, so the customer may be prompted.
    throw Object.assign(
      new Error(
        "Safaricom did not answer. Check with the customer before trying again.",
      ),
      { status: 504, uncertain: true },
    );
  });
  const daraja: any = await response.json();
  if (!response.ok || daraja.ResponseCode !== "0") {
    throw Object.assign(
      new Error(
        daraja.errorMessage || daraja.ResponseDescription || "STK Push failed",
      ),
      { status: 502 },
    );
  }
  return daraja;
}

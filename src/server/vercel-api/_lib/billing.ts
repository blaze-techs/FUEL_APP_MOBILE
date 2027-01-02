/**
 * The plan of a station and what was paid for it. Every price is worked out
 * here, every payment is confirmed by Paystack, by Safaricom or by the founder,
 * and one payment adds one period, however often it is looked at.
 */
import {
  couponFor,
  moneyOf,
  paidUntil,
  priceOf,
  toPay,
  type Money,
  type PayWay,
  type Period,
  type PlatformSettings,
} from "../../../react-app/lib/plans.js";
import { mpesaStkPush, mpesaStkQuery } from "./integrations-core.js";
import {
  askCompany,
  darajaOf,
  openCheckout,
  payKeys,
  type Keys,
} from "./pay-ways.js";
import { normalizeKenyanPhone } from "./mpesa.js";
import {
  db,
  fail,
  getRecord,
  listRecords,
  putRecord,
  type PlatformRow,
} from "./platform.js";
import { decodeStored } from "./station-snapshot-for-grant.js";

export interface PlanPayment {
  gateway: PayWay | "founder";
  amount: number;
  currency: Money;
  planId: string;
  billingPeriod: Period;
  date: string;
  coupon?: string;
  /** The code the customer typed in, or the receipt of M-PESA. */
  code?: string;
  phone?: string;
  checkout?: string;
  byUser?: string;
  email?: string;
  note?: string;
}
export type PaymentStatus =
  "pending" | "waiting" | "success" | "failed" | "refused";

const subId = (stationId: string) => `sub:${stationId}`;

/** The ways that work now: switched on, and with keys that open. */
export function openWays(
  s: PlatformSettings,
  keys: Keys,
): Record<PayWay, boolean> {
  const m = s.ways.manual;
  return {
    card: s.ways.card.on && !!keys.card,
    flutterwave: s.ways.flutterwave.on && !!keys.flutterwave,
    stripe: s.ways.stripe.on && !!keys.stripe,
    paypal: s.ways.paypal.on && !!keys.paypal,
    mpesa: s.ways.mpesa.on && !!keys.mpesa,
    manual: m.on && !!(m.till || m.paybill || m.bank),
  };
}

/** The plan as it stands. The first look starts the trial, once. */
export async function planOf(
  stationId: string,
  ownerId: string,
  s: PlatformSettings,
): Promise<Record<string, any>> {
  const row = await getRecord(subId(stationId));
  if (row) return row.data;
  // Written by the earlier version into the records of the station.
  const old = async (key: string) => {
    const { data } = await db()
      .from("app_kv")
      .select("data")
      .eq("id", `${key}__${ownerId}__${stationId}`)
      .maybeSingle();
    return decodeStored(data?.data) as any;
  };
  const before = await old("app_subscription");
  const start = new Date();
  const sub = before?.createdAt
    ? { ...before, applied: before.reference ? [before.reference] : [] }
    : {
        planId: s.plans[0].id,
        billingPeriod: "monthly",
        onTrial: s.trialDays > 0,
        trialStartedAt: start.toISOString(),
        trialEndsAt: new Date(
          start.getTime() + s.trialDays * 864e5,
        ).toISOString(),
        subscriptionPaidUntil: null,
        currentPeriodStartedAt: null,
        createdAt: start.toISOString(),
        applied: [],
      };
  await putRecord({
    id: subId(stationId),
    kind: "subscription",
    station_id: stationId,
    data: sub,
  });
  const payments = before ? await old("app_subscription_payments") : null;
  for (const p of Array.isArray(payments) ? payments.slice(0, 50) : [])
    if (p?.reference && !(await getRecord(String(p.reference))))
      await putRecord({
        id: String(p.reference),
        kind: "payment",
        station_id: stationId,
        status: p.status === "success" ? "success" : "pending",
        data: {
          gateway: "card",
          amount: Number(p.amount) || 0,
          currency: p.currency === "KES" ? "KES" : "USD",
          planId: String(p.planId),
          billingPeriod: p.billingPeriod === "yearly" ? "yearly" : "monthly",
          date: String(p.date || start.toISOString()),
        } satisfies PlanPayment,
      });
  return sub;
}

export const paymentsOf = (stationId: string) =>
  listRecords<PlanPayment>("payment", { station: stationId, limit: 100 });

/** What is to pay, and with which coupon. */
export async function quote(
  s: PlatformSettings,
  way: PayWay,
  planId: string,
  period: Period,
  code?: string,
): Promise<{
  amount: number;
  full: number;
  currency: Money;
  coupon?: string;
}> {
  const plan = s.plans.find((p) => p.id === planId && p.on);
  if (!plan) throw fail("This plan is not offered.", 400);
  const currency = moneyOf(way, s);
  const full = priceOf(plan, period, currency);
  if (full == null)
    throw fail(
      period === "yearly"
        ? "This plan has no price by the year."
        : `This plan has no price in ${currency} yet.`,
      400,
    );
  if (full <= 0) throw fail("This plan is free.", 400);
  if (!code?.trim()) return { amount: full, full, currency };
  const used = (await listRecords<PlanPayment>("payment", { limit: 2000 }))
    .filter((p) => p.status === "success" || p.status === "waiting")
    .filter((p) => p.data.coupon === code.trim().toUpperCase()).length;
  const c = couponFor(code, s, used);
  if ("error" in c) throw fail(c.error, 400);
  return {
    amount: toPay(full, c.percent, currency),
    full,
    currency,
    coupon: c.code,
  };
}

/**
 * Adds the period of a payment to the plan. The plan remembers which payments
 * it has, and is written first, so nothing is ever added twice or lost.
 */
export async function applyPayment(
  row: PlatformRow<PlanPayment>,
  s: PlatformSettings,
  ownerId: string,
  by?: string,
): Promise<Record<string, any>> {
  const stationId = String(row.station_id);
  const sub = await planOf(stationId, ownerId, s);
  const applied: string[] = Array.isArray(sub.applied) ? sub.applied : [];
  let next = sub;
  if (!applied.includes(row.id)) {
    const p = paidUntil(sub.subscriptionPaidUntil, row.data.billingPeriod);
    next = {
      ...sub,
      planId: row.data.planId,
      billingPeriod: row.data.billingPeriod,
      onTrial: false,
      trialEndsAt: null,
      subscriptionPaidUntil: p.until,
      currentPeriodStartedAt: p.from,
      reference: row.id,
      applied: [...applied, row.id].slice(-100),
    };
    await putRecord(
      {
        id: subId(stationId),
        kind: "subscription",
        station_id: stationId,
        data: next,
      },
      by,
    );
  }
  if (row.status !== "success")
    await putRecord(
      {
        id: row.id,
        kind: "payment",
        station_id: stationId,
        status: "success",
        data: row.data,
      },
      by,
    );
  return next;
}

/** Asks the provider. Only its own "paid", for the right amount, counts. */
export async function settle(
  row: PlatformRow<PlanPayment>,
  s: PlatformSettings,
  ownerId: string,
): Promise<{ status: PaymentStatus; why?: string }> {
  if (row.status !== "pending") return { status: row.status as PaymentStatus };
  const { keys } = await payKeys();
  const mark = (status: PaymentStatus, why: string) =>
    putRecord({
      id: row.id,
      kind: "payment",
      station_id: row.station_id,
      status,
      data: { ...row.data, note: why },
    });
  if (row.data.gateway === "mpesa") {
    const creds = darajaOf(keys.mpesa);
    if (!creds || !row.data.checkout) return { status: "pending" };
    const r = await mpesaStkQuery({
      creds,
      checkoutRequestId: row.data.checkout,
    });
    if (r.outcome === "paid") {
      await applyPayment(row, s, ownerId);
      return { status: "success" };
    }
    if (r.outcome === "failed") {
      const why = String(r.result_desc || "It was not paid.");
      await mark("failed", why);
      return { status: "failed", why };
    }
    return { status: "pending" };
  }
  const way = row.data.gateway;
  if (way === "manual" || way === "founder") return { status: "pending" };
  const k = keys[way];
  if (!k)
    return { status: "pending", why: "This way of paying is not set up now." };
  const v = await askCompany(way, k, {
    reference: row.id,
    checkout: row.data.checkout,
    stationId: String(row.station_id),
    old: Date.now() - Date.parse(row.data.date) > 864e5,
  });
  if (v.is === "open") return { status: "pending", why: v.why };
  const right =
    v.is === "paid" &&
    v.reference === row.id &&
    v.currency.toUpperCase() === row.data.currency &&
    Math.abs(v.amount - row.data.amount) < 0.01;
  if (!right) {
    const why =
      v.is === "failed" ? v.why : "The payment does not match what was asked.";
    await mark("failed", why);
    return { status: "failed", why };
  }
  await applyPayment(
    v.receipt ? { ...row, data: { ...row.data, code: v.receipt } } : row,
    s,
    ownerId,
  );
  return { status: "success" };
}

/** Looks at every payment that was started and not finished, of all stations. */
export async function settleOpen(s: PlatformSettings) {
  const rows = (await listRecords<PlanPayment>("payment", { limit: 2000 }))
    .filter(
      (p) =>
        p.status === "pending" &&
        Date.now() - Date.parse(p.data.date) < 14 * 864e5,
    )
    .slice(0, 40);
  const out = { looked: rows.length, paid: 0, failed: 0 };
  for (const p of rows) {
    const { data } = await db()
      .from("stations")
      .select("owner_id")
      .eq("id", String(p.station_id))
      .maybeSingle();
    if (!data?.owner_id) continue;
    const r = await settle(p, s, String(data.owner_id)).catch(() => null);
    if (r?.status === "success") out.paid += 1;
    if (r?.status === "failed") out.failed += 1;
  }
  return out;
}

export async function start(
  s: PlatformSettings,
  way: PayWay,
  input: {
    stationId: string;
    userId: string;
    email: string;
    planId: string;
    period: Period;
    coupon?: string;
    phone?: string;
    code?: string;
    callback: string;
  },
): Promise<{
  reference: string;
  status: PaymentStatus;
  url?: string;
  amount: number;
  currency: Money;
}> {
  const { keys } = await payKeys();
  if (!openWays(s, keys)[way])
    throw fail("This way of paying is not open.", 503);
  const q = await quote(s, way, input.planId, input.period, input.coupon);
  const reference = `FUELPRO-${input.stationId}-${crypto.randomUUID()}`;
  const data: PlanPayment = {
    gateway: way,
    amount: q.amount,
    currency: q.currency,
    planId: input.planId,
    billingPeriod: input.period,
    date: new Date().toISOString(),
    byUser: input.userId,
    email: input.email,
    ...(q.coupon && { coupon: q.coupon }),
  };
  const save = (status: PaymentStatus, more: Partial<PlanPayment> = {}) =>
    putRecord(
      {
        id: reference,
        kind: "payment",
        station_id: input.stationId,
        status,
        data: { ...data, ...more },
      },
      input.userId,
    );
  const out = { reference, amount: q.amount, currency: q.currency };

  // A coupon for the whole price: there is nothing to pay.
  if (q.amount <= 0) {
    await save("waiting", { note: "Coupon for the whole price" });
    return { ...out, status: "waiting" };
  }

  if (way === "manual") {
    const code = String(input.code || "")
      .trim()
      .toUpperCase()
      .slice(0, 60);
    if (code.length < 5)
      throw fail("Enter the M-PESA code or bank reference.", 400);
    const same = (
      await listRecords<PlanPayment>("payment", { limit: 2000 })
    ).find((p) => p.data.code === code && p.status !== "refused");
    if (same) throw fail("This code was sent before.", 409);
    await save("waiting", { code });
    return { ...out, status: "waiting" };
  }

  if (way === "mpesa") {
    let phone = "";
    try {
      phone = normalizeKenyanPhone(String(input.phone || ""));
    } catch {
      throw fail("Enter a Kenyan phone number.", 400);
    }
    await save("pending", { phone });
    const r = await mpesaStkPush({
      creds: darajaOf(keys.mpesa)!,
      phoneNumber: phone,
      amount: q.amount,
      accountReference: "FuelPro",
      transactionDesc: "Subscription",
      callbackUrl: process.env.MPESA_CALLBACK_URL || undefined,
    });
    if (!r.success) {
      if (!r.uncertain)
        await save("failed", { phone, note: String(r.error || "") });
      throw fail(String(r.error || "M-PESA refused the request."), 502);
    }
    await save("pending", { phone, checkout: String(r.checkout_request_id) });
    return { ...out, status: "pending" };
  }

  if (!input.email)
    throw fail(
      "A verified account email is required for this way of paying",
      400,
    );
  await save("pending");
  try {
    const page = await openCheckout(way, keys[way]!, {
      reference,
      amount: q.amount,
      currency: q.currency,
      email: input.email,
      back: input.callback,
      stationId: input.stationId,
      meta: {
        userId: input.userId,
        planId: input.planId,
        billingPeriod: input.period,
      },
    });
    if (page.checkout) await save("pending", { checkout: page.checkout });
    return { ...out, status: "pending", url: page.url };
  } catch (e) {
    await save("failed", { note: (e as Error).message.slice(0, 200) });
    throw e;
  }
}

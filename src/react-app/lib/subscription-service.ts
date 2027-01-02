/**
 * The plans, and where a station stands. The server keeps the plan and the
 * payments and asks Paystack itself whether a payment came in; nothing here can
 * make a plan "paid".
 */

import type {
  Money,
  PayWay,
  Period,
  Plan,
  PlatformSettings,
} from "@/react-app/lib/plans";

export interface SubscriptionState {
  planId: string;
  billingPeriod: "monthly" | "yearly";
  onTrial: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  subscriptionPaidUntil: string | null;
  currentPeriodStartedAt: string | null;
  hasActiveSubscription: boolean;
  subscriptionLapsed: boolean;
  createdAt: string | null;
}

export interface SubscriptionPayment {
  id: string;
  reference: string;
  gateway: PayWay | "founder";
  amount: number;
  currency: Money;
  /** waiting: sent to us, and looked up by a person. */
  status: "success" | "failed" | "pending" | "waiting" | "refused";
  date: string;
  planId: string;
  billingPeriod: Period;
  code?: string;
  coupon?: string;
  note?: string;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function currencySymbol(c: string): string {
  if (c === "KES") return "KSh";
  if (c === "USD") return "$";
  if (c === "EUR") return "€";
  if (c === "GBP") return "£";
  return c;
}

/** What the server knows about the plan of a station. */
export interface BillingState {
  subscription: SubscriptionState;
  payments: SubscriptionPayment[];
  plans: Plan[];
  /** The ways to pay that are open now. */
  ways: {
    card: false | { currency: Money };
    flutterwave?: false | { currency: Money };
    stripe?: false | { currency: Money };
    paypal?: false | { currency: Money };
    mpesa: boolean;
    manual: false | PlatformSettings["ways"]["manual"];
  };
}

export async function askBilling<T = Record<string, unknown>>(
  token: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch("/api/subscription", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
  };
  if (!res.ok || !data.success)
    throw new Error(
      data.error || `The billing service did not answer (${res.status}).`,
    );
  return data as T;
}

/** References of this app carry the station: `FUELPRO-<station>-<random>`. */
export function stationOfReference(reference: string): string | null {
  const id = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  return (
    new RegExp(`^FUELPRO-(${id})-${id}$`, "i").exec(reference)?.[1] || null
  );
}
export function returnedReference(): string | null {
  const q = new URLSearchParams(window.location.search);
  const r = q.get("reference") || q.get("trxref") || "";
  return stationOfReference(r) ? r : null;
}

export type PlanState = "trial" | "paid" | "ended" | "free";
/** Where the station stands today, from the dates and not from old flags. */
export function planState(s: SubscriptionState, now = Date.now()): PlanState {
  const after = (d: string | null) => !!d && new Date(d).getTime() > now;
  if (after(s.subscriptionPaidUntil)) return "paid";
  if (s.subscriptionPaidUntil) return "ended";
  if (s.onTrial && after(s.trialEndsAt)) return "trial";
  return s.onTrial ? "ended" : "free";
}

export function trialDaysLeft(s: SubscriptionState): number {
  if (!s.onTrial || !s.trialEndsAt) return 0;
  const diff = new Date(s.trialEndsAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86_400_000));
}

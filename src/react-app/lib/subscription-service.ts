/**
 * The plans, and where a station stands. The server keeps the plan and the
 * payments and asks Paystack itself whether a payment came in; nothing here can
 * make a plan "paid".
 */

/* ───────────────────────── Types ───────────────────────── */

export interface SubscriptionPlan {
  id: string;
  name: string;
  description: string;
  price: number; // monthly price (0 = free)
  yearlyPrice: number | null; // yearly price (discounted) when available
  currency: string;
  maxUsers: number | null; // null = unlimited
  features: string[];
  badge?: string; // "Most Popular" etc.
}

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

export type PaymentStatus = "success" | "failed" | "pending";

export interface SubscriptionPayment {
  id: string;
  gateway: "mpesa" | "card" | "manual";
  amount: number;
  currency: string;
  status: PaymentStatus;
  date: string;
  planId: string;
  billingPeriod: "monthly" | "yearly";
  reference?: string;
}

/* ───────────────────────── Plan catalog ───────────────────────── */

export const PLANS: SubscriptionPlan[] = [
  {
    id: "starter",
    name: "Starter",
    description: "For single-station operators getting started.",
    price: 0,
    yearlyPrice: null,
    currency: "USD",
    maxUsers: 1,
    features: [
      "1 station",
      "1 user",
      "Core sales, inventory & expenses",
      "Invoices & receipts",
      "Community support",
    ],
  },
  {
    id: "professional",
    name: "Professional",
    badge: "Most Popular",
    description: "For growing stations running the full business.",
    price: 19,
    yearlyPrice: 190,
    currency: "USD",
    maxUsers: 5,
    features: [
      "Up to 5 users",
      "Everything in Starter",
      "Reports & analytics",
      "Payroll, leave & team",
      "WhatsApp & email delivery",
      "M-Pesa / card payments",
      "Priority support",
    ],
  },
  {
    id: "business",
    name: "Business",
    description: "For multi-station networks & larger teams.",
    price: 49,
    yearlyPrice: 490,
    currency: "USD",
    maxUsers: null,
    features: [
      "Unlimited users",
      "Everything in Professional",
      "Multi-station combined view",
      "Advanced analytics & audit",
      "API & webhooks",
      "Dedicated support",
    ],
  },
];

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

export function planById(id: string): SubscriptionPlan | undefined {
  return PLANS.find((p) => p.id === id);
}

export function planPrice(
  plan: SubscriptionPlan,
  period: "monthly" | "yearly",
): number {
  if (period === "yearly" && plan.yearlyPrice !== null) return plan.yearlyPrice;
  return plan.price;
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
  /** Card payments are set up on the server. */
  canPay: boolean;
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
      /PAYSTACK/.test(data.error || "")
        ? "Card payments are not set up yet."
        : data.error || `The billing service did not answer (${res.status}).`,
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

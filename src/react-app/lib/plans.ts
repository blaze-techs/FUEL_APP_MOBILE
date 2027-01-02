/**
 * The plans, their prices and what the founder sets for the whole app. Without
 * imports: the server works out every price with it, and the page shows the
 * same one.
 */
export type Money = "USD" | "KES";
export type Period = "monthly" | "yearly";
export type PayWay =
  "mpesa" | "manual" | "card" | "flutterwave" | "stripe" | "paypal";
export const PAY_WAYS: PayWay[] = [
  "mpesa",
  "manual",
  "card",
  "flutterwave",
  "stripe",
  "paypal",
];

export interface Plan {
  id: string;
  name: string;
  description: string;
  features: string[];
  /** null: no limit. */
  maxUsers: number | null;
  badge?: string;
  on: boolean;
  prices: Partial<Record<Money, { monthly: number; yearly: number | null }>>;
}
export interface Coupon {
  code: string;
  percent: number;
  /** Last day it works, or "". */
  until: string;
  /** 0: no limit. */
  maxUses: number;
  on: boolean;
}
export interface Notice {
  id: string;
  title: string;
  text: string;
  tone: "info" | "warn" | "urgent";
  /** Days, or "" for now and for ever. */
  from: string;
  until: string;
  on: boolean;
}
export interface PlatformSettings {
  plans: Plan[];
  trialDays: number;
  ways: {
    card: { on: boolean; currency: Money };
    flutterwave: { on: boolean; currency: Money };
    stripe: { on: boolean; currency: Money };
    /** PayPal has no shillings. */
    paypal: { on: boolean };
    mpesa: { on: boolean };
    manual: {
      on: boolean;
      till: string;
      paybill: string;
      account: string;
      bank: string;
      note: string;
    };
  };
  coupons: Coupon[];
  notices: Notice[];
  maintenance: { on: boolean; text: string; until: string };
  /** Pages nobody sees until they are switched on again. */
  hidden: string[];
}

export const DEFAULT_PLATFORM: PlatformSettings = {
  plans: [
    {
      id: "starter",
      name: "Starter",
      description: "For single-station operators getting started.",
      maxUsers: 1,
      on: true,
      prices: {
        USD: { monthly: 0, yearly: null },
        KES: { monthly: 0, yearly: null },
      },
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
      maxUsers: 5,
      on: true,
      prices: { USD: { monthly: 19, yearly: 190 } },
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
      maxUsers: null,
      on: true,
      prices: { USD: { monthly: 49, yearly: 490 } },
      features: [
        "Unlimited users",
        "Everything in Professional",
        "Multi-station combined view",
        "Advanced analytics & audit",
        "API & webhooks",
        "Dedicated support",
      ],
    },
  ],
  trialDays: 14,
  ways: {
    card: { on: true, currency: "USD" },
    flutterwave: { on: false, currency: "KES" },
    stripe: { on: false, currency: "USD" },
    paypal: { on: false },
    mpesa: { on: false },
    manual: {
      on: false,
      till: "",
      paybill: "",
      account: "",
      bank: "",
      note: "",
    },
  },
  coupons: [],
  notices: [],
  maintenance: { on: false, text: "", until: "" },
  hidden: [],
};

/** Pages that cannot be switched off: without them nobody gets any further. */
export const ALWAYS_ON = ["dashboard", "settings", "sales", "subscription"];

const str = (v: unknown, most = 200) =>
  String(v ?? "")
    .trim()
    .slice(0, most);
const num = (v: unknown, least: number, most: number, or: number) => {
  const n = Number(v);
  return v !== "" && v != null && Number.isFinite(n) && n >= least && n <= most
    ? n
    : or;
};
const day = (v: unknown) =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(String(v)))
    ? String(v)
    : "";
const list = <T>(v: unknown, most: number, f: (x: any) => T | null): T[] =>
  (Array.isArray(v) ? v : [])
    .slice(0, most)
    .map(f)
    .filter((x): x is T => x !== null);

/** Whatever was saved, made whole: never a price or a date that is not one. */
export function cleanPlatform(raw: unknown): PlatformSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const d = DEFAULT_PLATFORM;
  const price = (p: any) => {
    if (!p || p.monthly === "" || p.monthly == null) return undefined;
    const monthly = num(p.monthly, 0, 1e7, -1);
    if (monthly < 0) return undefined;
    const yearly = num(p.yearly, 0, 1e8, -1);
    return {
      monthly: Math.round(monthly * 100) / 100,
      yearly: yearly > 0 ? Math.round(yearly * 100) / 100 : null,
    };
  };
  const plans = Array.isArray(r.plans)
    ? list<Plan>(r.plans, 12, (p) => {
        const id = str(p?.id, 40)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-");
        if (!id || !str(p?.name)) return null;
        const USD = price(p.prices?.USD);
        const KES = price(p.prices?.KES);
        return {
          id,
          name: str(p.name, 60),
          description: str(p.description),
          features: list(p.features, 20, (f) => str(f, 120) || null),
          maxUsers:
            p.maxUsers == null || p.maxUsers === ""
              ? null
              : num(p.maxUsers, 1, 10000, 1),
          ...(str(p.badge, 30) && { badge: str(p.badge, 30) }),
          on: p.on !== false,
          prices: { ...(USD && { USD }), ...(KES && { KES }) },
        };
      })
    : d.plans;
  const w = r.ways || {};
  return {
    plans: plans.length ? plans : d.plans,
    trialDays: num(r.trialDays, 0, 365, d.trialDays),
    ways: {
      card: {
        on: w.card ? w.card.on !== false : d.ways.card.on,
        currency: w.card?.currency === "KES" ? "KES" : "USD",
      },
      flutterwave: {
        on: w.flutterwave?.on === true,
        currency: w.flutterwave?.currency === "USD" ? "USD" : "KES",
      },
      stripe: {
        on: w.stripe?.on === true,
        currency: w.stripe?.currency === "KES" ? "KES" : "USD",
      },
      paypal: { on: w.paypal?.on === true },
      mpesa: { on: w.mpesa?.on === true },
      manual: {
        on: w.manual?.on === true,
        till: str(w.manual?.till, 20),
        paybill: str(w.manual?.paybill, 20),
        account: str(w.manual?.account, 40),
        bank: str(w.manual?.bank),
        note: str(w.manual?.note, 400),
      },
    },
    coupons: list<Coupon>(r.coupons, 200, (c) => {
      const code = str(c?.code, 30)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, "");
      const percent = num(c?.percent, 1, 100, 0);
      return code && percent
        ? {
            code,
            percent,
            until: day(c.until),
            maxUses: num(c.maxUses, 0, 1e6, 0),
            on: c.on !== false,
          }
        : null;
    }),
    notices: list<Notice>(r.notices, 50, (n) =>
      str(n?.title, 100) || str(n?.text, 600)
        ? {
            id: str(n.id, 40) || Math.random().toString(36).slice(2, 10),
            title: str(n.title, 100),
            text: str(n.text, 600),
            tone: ["warn", "urgent"].includes(n.tone) ? n.tone : "info",
            from: day(n.from),
            until: day(n.until),
            on: n.on !== false,
          }
        : null,
    ),
    maintenance: {
      on: r.maintenance?.on === true,
      text: str(r.maintenance?.text, 400),
      until: str(r.maintenance?.until, 40),
    },
    hidden: list(r.hidden, 100, (x) => str(x, 60) || null).filter(
      (x) => !ALWAYS_ON.includes(x),
    ),
  };
}

export const moneyOf = (way: PayWay, s: PlatformSettings): Money =>
  way === "paypal"
    ? "USD"
    : way === "card" || way === "flutterwave" || way === "stripe"
      ? s.ways[way].currency
      : "KES";

/** What a plan costs, or null when it has no price in this money. */
export function priceOf(
  plan: Plan | undefined,
  period: Period,
  money: Money,
): number | null {
  const p = plan?.prices[money];
  if (!p) return null;
  return period === "yearly" ? p.yearly : p.monthly;
}

export const today = (now = Date.now()) =>
  new Date(now + 3 * 3600_000).toISOString().slice(0, 10);

export function couponFor(
  code: string,
  s: PlatformSettings,
  used: number,
  now = Date.now(),
): Coupon | { error: string } {
  const c = s.coupons.find((x) => x.code === code.trim().toUpperCase());
  if (!c || !c.on) return { error: "This code does not exist." };
  if (c.until && c.until < today(now)) return { error: "This code has ended." };
  if (c.maxUses && used >= c.maxUses)
    return { error: "This code was used as often as it may be." };
  return c;
}

/** After the coupon. M-PESA takes whole shillings, so KES is rounded to them. */
export function toPay(price: number, percent: number, money: Money): number {
  const n = price * (1 - percent / 100);
  return money === "KES" ? Math.round(n) : Math.round(n * 100) / 100;
}

export const activeNotices = (s: PlatformSettings, now = Date.now()) =>
  s.notices.filter(
    (n) =>
      n.on &&
      (!n.from || n.from <= today(now)) &&
      (!n.until || n.until >= today(now)),
  );

/** One period more, from the end of what is already paid. */
export function paidUntil(
  current: string | null | undefined,
  period: Period,
  now = new Date(),
): { from: string; until: string } {
  const from =
    current && new Date(current) > now ? new Date(current) : new Date(now);
  const until = new Date(from);
  const date = until.getUTCDate();
  if (period === "yearly") until.setUTCFullYear(until.getUTCFullYear() + 1);
  else until.setUTCMonth(until.getUTCMonth() + 1);
  // 31 January plus a month is the last day of February, not 3 March.
  if (until.getUTCDate() !== date) until.setUTCDate(0);
  return { from: from.toISOString(), until: until.toISOString() };
}

/**
 * How a till sale was paid. One sale can be paid in parts: some cash, the rest
 * by M-PESA. A sale saved before parts existed has only `paymentMethod`.
 */
export type PayMethod = "cash" | "mpesa" | "card" | "bank" | "credit";

export interface SalePayment {
  method: PayMethod;
  /** What it pays of the sale. */
  amount: number;
  /** M-PESA code, approval code of the card slip, or bank reference. */
  reference?: string;
  /** What M-PESA moved: it only takes whole shillings. */
  charged?: number;
  /** The provider's id of a request sent from the till. */
  request?: string;
  phone?: string;
  /** Cash handed over, and the change given back. */
  given?: number;
  change?: number;
  /** Last four digits of the card. */
  last4?: string;
  account?: string;
  /** Seen at the provider or on a statement, not only typed in. */
  checked?: boolean;
}

export interface PaidSale {
  total: number;
  paymentMethod: string;
  payments?: SalePayment[];
  items?: Array<{ fuelType?: string; total?: number }>;
}

export const METHOD_NAMES: Record<PayMethod, string> = {
  cash: "Cash",
  mpesa: "M-PESA",
  card: "Card",
  bank: "Bank",
  credit: "On account",
};

export const cents = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function paymentsOf(sale: PaidSale): SalePayment[] {
  if (Array.isArray(sale.payments) && sale.payments.length)
    return sale.payments;
  const known = Object.keys(METHOD_NAMES).includes(sale.paymentMethod);
  return [
    {
      method: known ? (sale.paymentMethod as PayMethod) : "cash",
      amount: cents(sale.total),
    },
  ];
}

/** The word kept with the sale: its method, or "split" for several. */
export function methodOf(payments: SalePayment[]): string {
  const kinds = [...new Set(payments.map((p) => p.method))];
  return kinds.length === 1 ? kinds[0] : kinds.length ? "split" : "cash";
}

/** "Cash + M-PESA", for lists and receipts. */
export function paidBy(sale: PaidSale): string {
  return [...new Set(paymentsOf(sale).map((p) => METHOD_NAMES[p.method]))].join(
    " + ",
  );
}

export function paidIn(sale: PaidSale, method: PayMethod): number {
  return cents(
    paymentsOf(sale)
      .filter((p) => p.method === method)
      .reduce((s, p) => s + (Number(p.amount) || 0), 0),
  );
}

const fuelOf = (sale: PaidSale) =>
  (sale.items || []).reduce(
    (s, i) => s + (i?.fuelType ? Number(i.total) || 0 : 0),
    0,
  );

/** M-PESA counts for the fuel first; the shift's till figure is fuel only. */
export function mpesaOnFuel(sale: PaidSale): number {
  return cents(Math.min(paidIn(sale, "mpesa"), fuelOf(sale)));
}

export const leftToPay = (total: number, payments: SalePayment[]) =>
  Math.max(0, cents(total - payments.reduce((s, p) => s + p.amount, 0)));

/** Totals of a list of sales per method. */
export function takings(sales: PaidSale[]): Record<PayMethod, number> {
  const out = { cash: 0, mpesa: 0, card: 0, bank: 0, credit: 0 };
  for (const s of sales)
    for (const p of paymentsOf(s))
      out[p.method] = cents(out[p.method] + p.amount);
  return out;
}

/** Amounts a customer is likely to hand over: exact, then the next notes. */
export function likelyCash(due: number, notes = [50, 100, 200, 500, 1000]) {
  const out = new Set<number>([cents(due)]);
  for (const n of notes) out.add(Math.ceil(due / n) * n);
  return [...out]
    .filter((n) => n >= due && n > 0)
    .sort((a, b) => a - b)
    .slice(0, 5);
}

/** KRA's own codes for how a sale was paid. */
export function kraPaymentCode(payments: SalePayment[]): string {
  const kinds = new Set(payments.map((p) => p.method));
  if (kinds.size === 2 && kinds.has("cash") && kinds.has("credit")) return "03";
  if (kinds.size !== 1) return "07";
  const only = [...kinds][0];
  return { cash: "01", credit: "02", card: "05", mpesa: "06", bank: "07" }[
    only
  ];
}

/**
 * The code and the amount in an M-PESA message, or a code typed by itself.
 * Codes are ten letters and digits with at least one digit.
 */
export function readMpesaCode(text: string): {
  code: string | null;
  amount: number | null;
  sender?: string;
} {
  const t = String(text || "").trim();
  const code =
    (t.toUpperCase().match(/\b[A-Z0-9]{10}\b/g) || []).find(
      (c) => /^[A-Z]/.test(c) && /\d/.test(c),
    ) || null;
  const money = /(?:KSH|KES)\.?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(t);
  const amount = money ? Number(money[1].replace(/,/g, "")) : null;
  const from =
    /received\s+(?:KSH|KES)\.?\s*[\d,.]+\s+from\s+(.+?)\s+(?:\+?\d[\d* ]{8,}|on\s)/i.exec(
      t,
    );
  return {
    code,
    amount: amount && Number.isFinite(amount) ? amount : null,
    ...(from ? { sender: from[1].trim() } : {}),
  };
}

/** The sale that already used this code. */
export function usedBy<T extends PaidSale & { invoiceNumber?: string }>(
  code: string,
  sales: T[],
): T | undefined {
  const c = code.trim().toUpperCase();
  return c
    ? sales.find((s) =>
        (s.payments || []).some(
          (p) =>
            p.method !== "cash" &&
            p.method !== "credit" &&
            (p.reference || "").toUpperCase() === c,
        ),
      )
    : undefined;
}

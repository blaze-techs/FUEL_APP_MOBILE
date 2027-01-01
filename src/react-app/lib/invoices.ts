/** One meaning of an invoice's total, payments and state, for every tab. */
import { recordDay } from "@/react-app/lib/record-fields";

export interface InvoicePayment {
  id: string;
  date: string;
  amount: number;
  method: string;
  reference?: string;
  by?: string;
}

export interface SavedInvoice {
  customerId?: string;
  customer?: { name?: string; address?: string; phone?: string };
  customerName?: string;
  date?: string;
  dueDate?: string;
  items?: any[];
  quantityLabel?: string;
  currency?: string;
  sourceQuotationId?: string;
  sourceQuotationNumber?: string;
  subtotalAmount?: number;
  taxRate?: number;
  taxAmount?: number;
  totalAmount?: number;
  notes?: string;
  status?: "unpaid" | "paid" | "void";
  payments?: InvoicePayment[];
  createdAt?: string;
  updatedAt?: string;
  voidedAt?: string;
  voidReason?: string;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function sumsOf(
  items: Array<{ qty?: unknown; price?: unknown; total?: unknown }>,
  taxRate: unknown,
) {
  const subtotal = cents(
    items.reduce((s, i) => s + cents(num(i.qty) * num(i.price)), 0),
  );
  const tax = cents(
    (subtotal * Math.min(100, Math.max(0, num(taxRate)))) / 100,
  );
  return { subtotal, tax, total: cents(subtotal + tax) };
}

/** Received so far. An invoice marked paid without payments is paid in full. */
export function paidOf(inv: SavedInvoice): number {
  const got = cents(
    (Array.isArray(inv.payments) ? inv.payments : []).reduce(
      (s, p) => s + num(p?.amount),
      0,
    ),
  );
  return inv.status === "paid" ? Math.max(got, num(inv.totalAmount)) : got;
}

export const balanceOf = (inv: SavedInvoice): number =>
  inv.status === "void"
    ? 0
    : Math.max(0, cents(num(inv.totalAmount) - paidOf(inv)));

/** The day it must be paid: the one on it, or 30 days after its date. */
export function dueOf(inv: SavedInvoice): string {
  if (recordDay(inv.dueDate)) return recordDay(inv.dueDate);
  const day = recordDay(inv.date);
  if (!day) return "";
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 30);
  return d.toISOString().slice(0, 10);
}

export type InvoiceState = "paid" | "part" | "unpaid" | "overdue" | "void";
export const STATE_LABELS: Record<InvoiceState, string> = {
  paid: "Paid",
  part: "Part paid",
  unpaid: "Unpaid",
  overdue: "Overdue",
  void: "Void",
};
export function stateOf(inv: SavedInvoice, today: string): InvoiceState {
  if (inv.status === "void") return "void";
  if (inv.status === "paid" || balanceOf(inv) < 0.005) return "paid";
  const due = dueOf(inv);
  if (due && due < today) return "overdue";
  return paidOf(inv) > 0 ? "part" : "unpaid";
}

/** Add a payment. When nothing is left to pay, the invoice is paid. */
export function withPayment(
  inv: SavedInvoice,
  payment: InvoicePayment,
): SavedInvoice {
  const next = { ...inv, payments: [...(inv.payments || []), payment] };
  return { ...next, status: balanceOf(next) < 0.005 ? "paid" : "unpaid" };
}

export function withoutPayment(inv: SavedInvoice, id: string): SavedInvoice {
  const next: SavedInvoice = {
    ...inv,
    status: "unpaid",
    payments: (inv.payments || []).filter((p) => p.id !== id),
  };
  return { ...next, status: balanceOf(next) < 0.005 ? "paid" : "unpaid" };
}

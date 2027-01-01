/**
 * The fuel statement ledger. `debt` is a RUNNING balance, so what is owed is
 * the last row's figure, never the sum of the column.
 */
import { sameName as sameAs } from "@/react-app/lib/names";
import { recordDay } from "./record-fields";
import type { DeliveryData } from "@/react-app/context/FuelContext";

/** Rows POS used to add as debt for card/bank sales to a named customer. */
export const POS_REG = "POS";
/** The same rows once settled: kept for the record, owing nothing. */
export const POS_PAID_REG = "POS (paid)";

/** Recompute running balances and totals from the rows' amounts. */
export function recalculateLedger(data: DeliveryData): DeliveryData {
  let balance = 0;
  let totalSupplied = 0;
  let totalPayments = 0;
  const rows = data.rows.map((row) => {
    const amount = Number(row.amount) || 0;
    balance += amount;
    if (row.reg === "PAYMENT") totalPayments += Math.abs(amount);
    else if (row.reg !== "Carried Over Debt")
      totalSupplied += Number(row.litres) || 0;
    return { ...row, debt: balance };
  });
  return {
    ...data,
    rows,
    totals: {
      ...data.totals,
      totalSupplied,
      totalPayments,
      balanceDue: balance,
    },
  };
}

/** Card and bank sales at the POS were paid on the spot: clear them. */
export function markPosSalesPaid(data: DeliveryData): DeliveryData {
  return recalculateLedger({
    ...data,
    rows: data.rows.map((row) =>
      row.reg === POS_REG ? { ...row, reg: POS_PAID_REG, amount: 0 } : row,
    ),
  });
}

/**
 * True for fuel supplied to the customer. The ledger also holds payments
 * (negative), debt carried from an earlier period, and POS sales that are
 * already counted by the pump meters.
 */
export function isDeliverySale(row: {
  reg?: unknown;
  amount?: unknown;
}): boolean {
  const reg = String(row.reg ?? "")
    .trim()
    .toUpperCase();
  return (
    ![
      "PAYMENT",
      "CARRIED OVER DEBT",
      POS_REG,
      POS_PAID_REG.toUpperCase(),
    ].includes(reg) && Number(row.amount) > 0
  );
}

const sameName = (a: string, b: string) => sameAs("customer", a, b);

/** Every customer's statement, worked out again. The open sheet is newer than
 * its saved copy. */
export function statementSheets(data: {
  clients?: Record<string, any>;
  deliveredTo?: string;
  deliveryData?: { rows?: any[] };
}): { name: string; sheet: DeliveryData }[] {
  const out: { name: string; rows: any[] }[] = [];
  for (const [key, c] of Object.entries(data.clients || {}))
    if (Array.isArray(c?.rows))
      out.push({ name: c.deliveredTo || key, rows: c.rows });
  const open = data.deliveredTo;
  if (open && data.deliveryData?.rows?.length) {
    const rows = data.deliveryData.rows;
    // The one with exactly this name first: two spellings are two sheets until
    // they are joined, and one must not take the place of the other.
    const exact = out.findIndex((s) => s.name === open);
    const at =
      exact >= 0 ? exact : out.findIndex((s) => sameName(s.name, open));
    if (at >= 0) out[at] = { name: open, rows };
    else out.push({ name: open, rows });
  }
  return out.map(({ name, rows }) => ({
    name,
    sheet: recalculateLedger({
      columns: [],
      rows,
      totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
    }),
  }));
}

/** What all statement customers of a station owe together. */
export const statementDebt = (
  data: Parameters<typeof statementSheets>[0],
): number =>
  statementSheets(data).reduce(
    (s, { sheet }) => s + Math.max(0, sheet.totals.balanceDue),
    0,
  );

export interface StatementPart {
  /** Owed before the first row that is shown. */
  brought: number;
  rows: any[];
  supplied: number;
  paid: number;
  balance: number;
}

/** A statement between two days. What was owed before is brought forward. */
export function statementBetween(
  data: DeliveryData,
  from: string,
  to: string,
): StatementPart {
  const { rows } = recalculateLedger(data);
  let brought = 0;
  const shown: any[] = [];
  for (const r of rows) {
    const day = recordDay(r.date);
    if (to && day && day > to) continue;
    // Debt from an older sheet has no day: it was there before the first one.
    if (from && (!day || day < from)) brought += Number(r.amount) || 0;
    else shown.push(r);
  }
  const part = recalculateLedger({
    columns: [],
    totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
    rows: [{ reg: "Carried Over Debt", amount: brought } as any, ...shown],
  });
  return {
    brought,
    rows: part.rows.slice(1),
    supplied: part.totals.totalSupplied,
    paid: part.totals.totalPayments,
    balance: part.totals.balanceDue,
  };
}

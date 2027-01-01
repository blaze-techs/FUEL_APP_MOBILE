/**
 * The fuel statement ledger. `debt` is a RUNNING balance, so what is owed is
 * the last row's figure, never the sum of the column.
 */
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

const sameName = (a: string, b: string) =>
  a.trim().replace(/\s+/g, " ").toLowerCase() ===
  b.trim().replace(/\s+/g, " ").toLowerCase();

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
    const at = out.findIndex((s) => sameName(s.name, open));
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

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

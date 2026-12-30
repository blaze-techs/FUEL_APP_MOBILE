import { describe, expect, it } from "vitest";
import {
  markPosSalesPaid,
  recalculateLedger,
} from "@/react-app/lib/delivery-ledger";

const row = (reg: string, litres: number, amount: number, debt = 0) => ({
  date: "2026-12-30",
  reg,
  fuel: "Diesel",
  litres,
  amount,
  name: "Client",
  debt,
});
// As the old POS code left it: a row's debt set to its own amount, and the
// running-balance column added up as if it were a list of debts.
const data = {
  columns: [],
  rows: [
    row("KAA 001A", 100, 17000, 17000),
    row("KAB 002B", 50, 8500, 25500),
    row("POS", 20, 3600, 3600),
    row("PAYMENT", 0, -5000, 24100),
  ],
  totals: { totalSupplied: 24100, totalPayments: 5000, balanceDue: 70200 },
};

describe("delivery ledger", () => {
  it("owes the final running balance, not the sum of the column", () => {
    expect(recalculateLedger(data).totals).toEqual({
      totalSupplied: 170,
      totalPayments: 5000,
      balanceDue: 24100,
    });
  });

  it("clears POS card/bank sales and leaves real debts alone", () => {
    const fixed = markPosSalesPaid(data);
    expect(fixed.totals.balanceDue).toBe(20500);
    expect(fixed.rows.map((r) => r.debt)).toEqual([17000, 25500, 25500, 20500]);
    expect(fixed.rows[2]).toMatchObject({ reg: "POS (paid)", litres: 20 });
    expect(markPosSalesPaid(fixed)).toEqual(fixed);
    expect(data.rows[2].reg).toBe("POS");
  });
});

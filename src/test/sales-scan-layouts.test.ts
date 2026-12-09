import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractSalesSheetFromText } from "@/react-app/lib/sales-scan-parser";

/**
 * Real shift sheets are not one shape. A scan must recover the same fields
 * from all of them, because every field feeds the Sales / Pump Reading /
 * Combined formats: per-pump opening and closing (KSh and litres), fuel
 * prices, expenses, till/M-Pesa, and the tank dips.
 *
 * The layouts below are the ones operators actually write:
 *  - tabular: one row per pump, columns for each counter
 *  - transposed: one column per pump, a label per counter
 *  - handwritten: three stacked lines per pump
 *  - sectioned: a PETROL block then a DIESEL block, fuel implied by the heading
 */

const TILL = 4500;
const CASH = 4000;

describe("tabular sheet (one row per pump)", () => {
  const sheet = `PUBLICAN ENERGY
DATE: 12/11/2026   SHIFT: DAY
PUMP   OPENING KSH   CLOSING KSH   OPENING LTR   CLOSING LTR   SALES KSH   SALES LTR
1      1234567       1240000       45678         45890         5433        212
2      2345678       2350000       56789         56875         4322        86
3      3456789       3461000       67890         67950         4211        60
TILL 4500
CASH 4000
EXPENSES
Lunch 300
Transport 200`;

  const result = extractSalesSheetFromText(sheet);

  it("recovers every pump, not just the header fields", () => {
    expect(result.pumps).toHaveLength(3);
  });

  it("maps each column to the right counter", () => {
    const first = result.pumps[0];
    expect(first.openingReading).toBe(1234567);
    expect(first.closingReading).toBe(1240000);
    expect(first.openingLitres).toBe(45678);
    expect(first.closingLitres).toBe(45890);
    expect(first.salesAmount).toBe(5433);
    expect(first.salesLitres).toBe(212);
  });

  it("keeps the header fields and the money totals", () => {
    expect(result.date).toBe("2026-11-12");
    expect(result.shift).toBe("Day");
    expect(result.tillAmount).toBe(TILL);
    expect(result.cashAmount).toBe(CASH);
  });

  it("recovers every expense line", () => {
    expect(result.expenses).toHaveLength(2);
    expect(result.expenses[0]).toMatchObject({ name: "Lunch", amount: 300 });
    expect(result.expenses[1]).toMatchObject({
      name: "Transport",
      amount: 200,
    });
  });
});

describe("transposed sheet (one column per pump)", () => {
  const sheet = `DATE 12/11/2026 SHIFT NIGHT
             PUMP 1      PUMP 2
OPENING KSH  1234567     2345678
CLOSING KSH  1240000     2350000
OPENING LTR  45678       56789
CLOSING LTR  45890       56875
TILL 3000
CASH 2000`;

  const result = extractSalesSheetFromText(sheet);

  it("reads a pump per column", () => {
    expect(result.pumps).toHaveLength(2);
    expect(result.pumps[0]).toMatchObject({
      openingReading: 1234567,
      closingReading: 1240000,
      openingLitres: 45678,
      closingLitres: 45890,
    });
    expect(result.pumps[1]).toMatchObject({
      openingReading: 2345678,
      closingReading: 2350000,
    });
  });

  it("keeps the shift and totals", () => {
    expect(result.shift).toBe("Night");
    expect(result.tillAmount).toBe(3000);
    expect(result.cashAmount).toBe(2000);
  });
});

describe("handwritten block (three lines per pump)", () => {
  const sheet = `DATE 12/11/2026 SHIFT DAY
PUMP 1
1234567 - 45678
1240000 - 45890
5433
TILL 4500`;

  it("still works, so the new layouts did not replace it", () => {
    const result = extractSalesSheetFromText(sheet);
    expect(result.pumps).toHaveLength(1);
    expect(result.pumps[0]).toMatchObject({
      openingReading: 1234567,
      closingReading: 1240000,
      openingLitres: 45678,
      closingLitres: 45890,
      salesAmount: 5433,
    });
  });
});

describe("sectioned sheet (fuel implied by the heading)", () => {
  const sheet = `DATE 12/11/2026 SHIFT DAY
PETROL
PUMP   OPENING KSH   CLOSING KSH   OPENING LTR   CLOSING LTR
P1     1234567       1240000       45678         45890
P2     2345678       2350000       56789         56875
DIESEL
PUMP   OPENING KSH   CLOSING KSH   OPENING LTR   CLOSING LTR
P1     3456789       3461000       67890         67950
TILL 5000`;

  const result = extractSalesSheetFromText(sheet);

  it("assigns each pump to the fuel section above it", () => {
    expect(result.pumps).toHaveLength(3);
    expect(result.pumps.map((p) => p.fuelType)).toEqual([
      "petrol",
      "petrol",
      "diesel",
    ]);
  });

  it("does not let the repeated header wipe the petrol rows", () => {
    expect(result.pumps[2].openingReading).toBe(3456789);
  });
});

describe("sheet with an explicit fuel price list", () => {
  const sheet = `DATE 12/11/2026 SHIFT DAY
PETROL 214.03
DIESEL 222.86
KEROSENE 191.38
PUMP 1
1234567 - 45678
1240000 - 45890
5433`;

  it("captures prices that the formats print", () => {
    const result = extractSalesSheetFromText(sheet);
    expect(result.fuelPricing.petrol).toBe(214.03);
    expect(result.fuelPricing.diesel).toBe(222.86);
  });
});

describe("a row whose counter went backwards", () => {
  // Keep the row visible for operator review, but mark it invalid so it
  // cannot be counted as a sale or auto-applied.
  const sheet = `DATE 12/11/2026 SHIFT DAY
PUMP   OPENING KSH   CLOSING KSH   OPENING LTR   CLOSING LTR
1      1234567       1240000       45678         45890
2      2350000       2345678       56875         56789`;

  it("is not turned into a sale", () => {
    const result = extractSalesSheetFromText(sheet);
    expect(result.pumps).toHaveLength(2);
    expect(result.pumps[0].openingReading).toBe(1234567);
    expect(result.pumps[1].openingReading).toBe(2350000);
    expect(result.pumps[1].salesAmount).toBeLessThan(0);
    expect(result.pumps[1].salesLitres).toBeLessThan(0);
    expect(result.pumps[1].confidence).toBe("low");
  });
});

describe("single-space OCR output", () => {
  // Tesseract collapses a table to single spaces. The reader must not depend on
  // the column padding a human wrote.
  it("reads a row-per-pump table with no column padding", () => {
    const sheet = `PUMP OPENING KSH CLOSING KSH OPENING LTR CLOSING LTR SALES KSH
1 1234567 1240000 45678 45890 5433
2 2345678 2350000 56789 56875 4322`;
    const result = extractSalesSheetFromText(sheet);
    expect(result.pumps).toHaveLength(2);
    expect(result.pumps[0]).toMatchObject({
      openingReading: 1234567,
      closingReading: 1240000,
      openingLitres: 45678,
      closingLitres: 45890,
      salesAmount: 5433,
    });
  });

  it("reads a column-per-pump table with no column padding", () => {
    const sheet = `PUMP 1 PUMP 2
OPENING KSH 1234567 2345678
CLOSING KSH 1240000 2350000
OPENING LTR 45678 56789
CLOSING LTR 45890 56875`;
    const result = extractSalesSheetFromText(sheet);
    expect(result.pumps).toHaveLength(2);
    expect(result.pumps[1]).toMatchObject({
      openingReading: 2345678,
      closingReading: 2350000,
    });
  });
});

describe("a real Tesseract read of a photographed shift sheet", () => {
  // Captured from the deployed OCR pipeline (94% confidence). Kept verbatim:
  // it is what the reader actually receives, including the header split over
  // two lines and TILL/CASH sharing one line.
  const text = readFileSync(
    resolve(__dirname, "fixtures/ocr/shift-sheet-tabular.txt"),
    "utf8",
  );
  const result = extractSalesSheetFromText(text);

  it("recovers all three pumps from a two-line header", () => {
    expect(result.pumps).toHaveLength(3);
    expect(result.pumps[0]).toMatchObject({
      openingReading: 1234567,
      closingReading: 1240000,
      openingLitres: 45678,
      closingLitres: 45890,
      salesAmount: 5433,
    });
  });

  it("keeps the date, shift and both totals", () => {
    expect(result.date).toBe("2026-11-12");
    expect(result.shift).toBe("Day");
    expect(result.tillAmount).toBe(4500);
    expect(result.cashAmount).toBe(4000);
  });

  it("reads the till from a line that also carries cash", () => {
    expect(result.tillAmount).not.toBe(result.cashAmount);
  });

  it("recovers both expenses and the derived total", () => {
    expect(result.expenses).toHaveLength(2);
    expect(result.totalSales).toBe(13966);
  });
});

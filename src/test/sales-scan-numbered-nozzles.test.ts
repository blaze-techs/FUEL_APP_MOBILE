import { describe, expect, it } from "vitest";
import { extractSalesSheetFromText } from "@/react-app/lib/sales-scan-parser";

describe("numbered nozzle shift records", () => {
  it("detects all seven nozzle identities, products, counters and carried-forward zero-sale rows", () => {
    const text = `
9th December 2026 Day
Total sales - 261,909.90
Till - 132,497
Lunch - 200
Boss Lunch - 1,750
Bank Deposit - 200
Home Security - 5,000
AMREF - 234.10 x 152 = 35,583.20
1. PETROL
Top - 78,452,040.14 - 513,025.67
Bottom - 78,358,018.67 - 512,624.23
Ksh Sales - 94,021.47
Litres - 401.44
2. DIESEL
Top - 233,316,718.16 - 1,650,903.23
Bottom - 233,211,954.83 - 1,650,455.78
Ksh Sales - 104,763.33
Litres - 447.45
3. DIESEL
Top - 58,065,894.07 - 426,279.76
Bottom - 58,065,894.07 - 426,279.76
Ksh Sales - 0.00
Litres - 0.00
No sale - Not in photo, carried forward from previous
4. PETROL
Top - 174,756,373.44 - 1,213,738.41
Bottom - 174,693,248.34 - 1,213,468.93
Ksh Sales - 63,125.10
Litres - 269.48
5. DIESEL
Top - 50,225,801.32 - 395,186.90
Bottom - 50,225,801.32 - 395,186.90
Ksh Sales - 0.00
Litres - 0.00
No sale - Not in photo, carried forward from previous
6. PETROL
Top - 33,143,827.02 - 211,668.77
Bottom - 33,143,827.02 - 211,668.77
Ksh Sales - 0.00
Litres - 0.00
No sale - Not in photo, carried forward from previous
7. PETROL
Top - 242,234,590.72 - 1,534,314.77
Bottom - 242,234,590.72 - 1,534,314.77
Ksh Sales - 0.00
Litres - 0.00
No sale - Not in photo, carried forward from previous
Totals
`;
    const result = extractSalesSheetFromText(text);
    expect(result.date).toBe("2026-12-09");
    expect(result.shift).toBe("Day");
    expect(result.pumps).toHaveLength(7);
    expect(result.pumps.map(({ name, fuelType }) => [name, fuelType])).toEqual([
      ["1", "petrol"],
      ["2", "diesel"],
      ["3", "diesel"],
      ["4", "petrol"],
      ["5", "diesel"],
      ["6", "petrol"],
      ["7", "petrol"],
    ]);
    expect(result.pumps.map((pump) => pump.salesAmount)).toEqual([
      94021.47, 104763.33, 0, 63125.1, 0, 0, 0,
    ]);
    expect(result.pumps.map((pump) => pump.salesLitres)).toEqual([
      401.44, 447.45, 0, 269.48, 0, 0, 0,
    ]);
    expect(result.totalSales).toBeCloseTo(261909.9, 2);
    expect(result.tillAmount).toBe(132497);
    expect(result.expenses).toContainEqual({ name: "Home", amount: 5000 });
    expect(
      result.expenses.reduce((sum, item) => sum + item.amount, 0),
    ).toBeCloseTo(42733.2, 2);
  });
});

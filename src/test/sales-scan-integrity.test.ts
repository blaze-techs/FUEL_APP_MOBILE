import { describe, it, expect } from "vitest";
import {
  mergeScannedPumps,
  type PumpRow,
} from "@/react-app/lib/sales-scan-apply";
import { previousShiftKey } from "@/react-app/lib/dates";
import { extractSalesSheetFromText } from "@/react-app/lib/sales-scan-parser";

const row = (id: string, k: number, l: number): PumpRow => ({
  id,
  openingKsh: k,
  closingKsh: k,
  openingL: l,
  closingL: l,
  salesL: 0,
  salesKsh: 0,
});
const N = [
  ["N1", 76698503.05, 505553.85],
  ["N2", 231988578.36, 1645231.07],
  ["N3", 57972990.82, 425882.95],
  ["N4", 174153496.3, 121172.05],
  ["N5", 50224953.88, 395183.78],
  ["N6", 33143331.51, 21166.65],
  ["N7", 208393190.78, 1356413.4],
] as const;
const working = () => ({
  petrol: N.slice(0, 4).map((n) => row(n[0], n[1], n[2])),
  diesel: N.slice(4).map((n) => row(n[0], n[1], n[2])),
});
const scan = (
  i: number,
  dK = 50000,
  dL = 250,
  extra: Record<string, unknown> = {},
) => ({
  name: N[i][0],
  openingReading: N[i][1],
  closingReading: N[i][1] + dK,
  openingLitres: N[i][2],
  closingLitres: N[i][2] + dL,
  ...extra,
});
const FT = ["petrol", "diesel"];

describe("nozzle integrity on scan merge", () => {
  it("matches all 7 nozzles with no warnings", () => {
    const r = mergeScannedPumps({
      pumps: N.map((_, i) => scan(i)),
      working: working(),
      fuelTypes: FT,
    });
    expect(r.matched).toBe(7);
    expect(r.unmatched).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
  it("warns when a nozzle is missing from the scan", () => {
    const r = mergeScannedPumps({
      pumps: N.slice(0, 6).map((_, i) => scan(i)),
      working: working(),
      fuelTypes: FT,
    });
    expect(r.warnings.join(" ")).toMatch(/Not found in the scan: N7/);
  });
  it("ignores and reports a duplicate nozzle", () => {
    const r = mergeScannedPumps({
      pumps: [scan(0), scan(0)],
      working: working(),
      fuelTypes: FT,
    });
    expect(r.matched).toBe(1);
    expect(r.warnings.join(" ")).toMatch(/more than once/);
  });
  it("refuses a mislabelled nozzle instead of overwriting another pump", () => {
    const r = mergeScannedPumps({
      pumps: [scan(0, 50000, 250, { name: "N7" })],
      working: working(),
      fuelTypes: FT,
    });
    expect(r.matched).toBe(0);
    expect(r.unmatched[0]).toMatch(/label says N7/);
    expect(r.working.diesel[2].salesKsh).toBe(0);
  });
  it("uses the photo opening but warns when it disagrees with the previous closing", () => {
    const p = scan(0);
    p.openingReading += 999;
    const r = mergeScannedPumps({
      pumps: [p],
      working: working(),
      fuelTypes: FT,
      continuityLocked: true,
    });
    expect(r.working.petrol[0].openingKsh).toBe(p.openingReading);
    expect(r.warnings.join(" ")).toMatch(
      /differs from the previous shift closing/,
    );
  });
  it("flags backward counters and implausible implied price", () => {
    const back = mergeScannedPumps({
      pumps: [scan(0, -5000, -10)],
      working: working(),
      fuelTypes: FT,
    });
    expect(back.matched).toBe(0);
    expect(back.unmatched.join(" ")).toMatch(/backward/);
    expect(
      mergeScannedPumps({
        pumps: [scan(0, 50000, 10)],
        working: working(),
        fuelTypes: FT,
      }).warnings.join(" "),
    ).toMatch(/plausible fuel price/);
  });
});

describe("previous shift key is timezone independent", () => {
  it("Day -> previous date Night, Night -> same date Day", () => {
    expect(previousShiftKey("2026-11-05", "Day")).toBe("2026-11-04_Night");
    expect(previousShiftKey("2026-11-05", "Night")).toBe("2026-11-05_Day");
    expect(previousShiftKey("2026-03-01", "Day")).toBe("2026-02-28_Night");
    expect(previousShiftKey("2027-01-01", "Day")).toBe("2026-12-31_Night");
  });
});

describe("fallback OCR sanity gate", () => {
  it("does not turn expense lines or tiny numbers into pumps or totals", () => {
    const f = extractSalesSheetFromText(
      "Total Sales = 212, oe\nA522 - 230 10x 20\nCH-3 2 / 290\nGenerator - 10 x 234.10",
    );
    expect(f.pumps).toHaveLength(0);
    expect(f.totalSales).toBeUndefined();
  });
  it("still reads a genuine total", () => {
    expect(
      extractSalesSheetFromText("Total sales = 101,199.64").totalSales,
    ).toBeCloseTo(101199.64, 2);
  });
});

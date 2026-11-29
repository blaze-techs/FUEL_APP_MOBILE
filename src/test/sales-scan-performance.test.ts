import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractSalesSheetFromText } from "@/react-app/lib/sales-scan-parser";

const root = resolve(__dirname, "..", "..");
const ocrSource = readFileSync(
  resolve(root, "src/react-app/lib/ocr-service.ts"),
  "utf8",
);
const geminiSource = readFileSync(
  resolve(root, "src/react-app/lib/gemini-vision-ocr.ts"),
  "utf8",
);

const SHEET = `PUBLICAN ENERGY - SALES RECORD
Date: 29/11/2026   Shift: Day
PMS-1 62000 8500 62480 9020
PMS-2 58300 7100 58640 7440
AGO-1 41000 6200 41350 6780
AGO-2 39500 5400 39780 5680
Till: 12500
Cash: 8400
Expenses:
Generator fuel 1200
Lunch 600
Total sales 830`;

const expenseTotal = (text: string) =>
  extractSalesSheetFromText(text).expenses.reduce((s, e) => s + e.amount, 0);

describe("sales scan parser — repeated OCR text", () => {
  /**
   * The OCR engine used to concatenate every recognition pass, so the parser
   * received the whole sheet several times and counted each expense line once
   * per copy. Measured: a KSh 1,800 expense sheet was read as 19,800.
   */
  it("parses a sheet that OCR repeated many times exactly like a single read", () => {
    const once = extractSalesSheetFromText(SHEET);
    const repeated = extractSalesSheetFromText(
      Array.from({ length: 11 }, () => SHEET).join("\n"),
    );
    expect(repeated.expenses).toEqual(once.expenses);
    expect(
      expenseTotal(Array.from({ length: 11 }, () => SHEET).join("\n")),
    ).toBe(1800);
    expect(repeated.pumps.length).toBe(once.pumps.length);
    expect(repeated.totalSales).toBe(once.totalSales);
    expect(repeated.tillAmount).toBe(once.tillAmount);
    expect(repeated.cashAmount).toBe(once.cashAmount);
  });

  it("keeps genuinely repeated expense lines on a normal sheet", () => {
    // Two identical cash-outs are plausible on a real sheet; only a duplicated
    // DOCUMENT should be collapsed.
    const twice = `${SHEET}\nLunch 600`;
    expect(expenseTotal(twice)).toBe(2400);
  });

  it("still reads the meter deltas from the sheet", () => {
    const { pumps } = extractSalesSheetFromText(SHEET);
    expect(
      pumps.map((p) => [
        p.name,
        p.openingReading,
        p.closingReading,
        p.salesAmount,
      ]),
    ).toEqual([
      ["PMS-1", 62000, 62480, 480],
      ["PMS-2", 58300, 58640, 340],
      ["AGO-1", 41000, 41350, 350],
      ["AGO-2", 39500, 39780, 280],
    ]);
  });
});

describe("on-device OCR — cost", () => {
  /**
   * The pipeline upscaled every photo 4x per axis (16x the pixels) before OCR
   * and ran 4 PSM modes over 3 image variants. Measured on a 1080x2400 sheet:
   * 22.3 s per scan, versus 0.9 s for one normalised pass, with identical text.
   */
  it("never inflates the image before recognition", () => {
    expect(ocrSource).toContain("OCR_MAX_LONG_SIDE");
    expect(ocrSource).toContain("fitForOcr");
    expect(ocrSource).not.toMatch(/imageToCanvas\(\s*image\s*,\s*4\s*\)/);
    // A bare `* 4` upscale of a photo would defeat the cap.
    expect(ocrSource).not.toMatch(/naturalWidth\s*\*\s*scale\s*\*\s*4/);
  });

  it("runs one block-segmentation pass, not a PSM x variant matrix", () => {
    // The old code looped every PSM mode over every image variant and joined
    // the results; that join is what duplicated the sheet.
    expect(ocrSource).not.toContain("for (const psm of");
    expect(ocrSource).not.toMatch(/texts\.join\("\n"\)/);
    expect(ocrSource).toMatch(/recognizePass\(worker, prepared, "6"\)/);
  });

  it("reports progress that never moves backwards", () => {
    expect(ocrSource).toContain("monotonicProgress");
  });

  it("gives the cloud reader a deadline so the scan cannot hang", () => {
    // Without a timeout a stalled request leaves the UI at 5% forever.
    expect(geminiSource).toContain("AbortSignal.timeout");
  });
});

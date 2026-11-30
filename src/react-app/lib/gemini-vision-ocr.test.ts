import { describe, expect, it } from "vitest";
import {
  fuelGeminiResultToSalesText,
  type GeminiFuelResult,
} from "@/react-app/lib/gemini-vision-ocr";

describe("structured Gemini fuel scan handoff", () => {
  it("preserves pump evidence, confidence, expenses, totals and notes", () => {
    const result: GeminiFuelResult = {
      date: "2026-11-30",
      shift: "Day",
      confidence: "medium",
      pumps: [
        {
          visiblePumpId: "PUMP-7",
          fuelType: "Diesel",
          openingReading: 1000,
          closingReading: 1100,
          openingLitres: 20,
          closingLitres: 25,
          writtenSalesAmount: 100,
          writtenSalesLitres: 5,
          evidence: "Meter row clearly visible",
          confidence: "medium",
        },
      ],
      expenses: [
        { name: "Generator", amount: 300, confidence: "high" },
        { name: "Lunch", amount: null, confidence: "low" },
      ],
      tillAmount: 500,
      cashAmount: 200,
      totalSalesWritten: 100,
      notes: ["Verify faded handwritten amount."],
    };
    const text = fuelGeminiResultToSalesText(result);
    expect(text).toContain("PUMP-7");
    expect(text).toContain("Meter row clearly visible");
    expect(text).toContain("Expense: Generator - 300");
    expect(text).toContain("Expense: Lunch - unreadable amount");
    expect(text).toContain("OCR confidence low");
    expect(text).toContain("Total Sales: 100");
    expect(text).toContain("Till: 500");
    expect(text).toContain("Cash: 200");
    expect(text).toContain("Verify faded handwritten amount.");
  });
});

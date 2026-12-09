import { describe, expect, it } from "vitest";
import {
  fuelGeminiResultToSalesText,
  type GeminiFuelResult,
} from "@/react-app/lib/gemini-vision-ocr";

describe("fuelGeminiResultToSalesText", () => {
  it("retains expenses even when no pump counters were read", () => {
    const result: GeminiFuelResult = {
      date: "2026-12-09",
      shift: "Day",
      confidence: "medium",
      pumps: [],
      expenses: [
        {
          name: "Lunch",
          amount: 200,
          confidence: "high",
          evidence: "Lunch 200",
        },
      ],
      tanks: [],
      tillAmounts: [],
      tillAmount: null,
      cashAmount: null,
      totalSalesWritten: null,
      notes: [],
    };

    expect(fuelGeminiResultToSalesText(result)).toContain("Lunch: 200");
  });

  it("keeps the visible pump, tank, till and cash values", () => {
    const result: GeminiFuelResult = {
      date: "2026-12-09",
      shift: "Night",
      confidence: "high",
      pumps: [
        {
          visiblePumpId: "PMS-1",
          fuelType: "Petrol",
          openingReading: 1000,
          openingLitres: 10,
          closingReading: 1250,
          closingLitres: 11,
          writtenSalesAmount: 250,
          writtenSalesLitres: 1,
          evidence: "PMS-1 row",
          confidence: "high",
        },
      ],
      expenses: [],
      tanks: [
        {
          fuelType: "Petrol",
          opening: 4000,
          closing: 3800,
          confidence: "high",
          evidence: "Petrol dip row",
        },
      ],
      tillAmounts: [500, 250],
      tillAmount: 750,
      cashAmount: 100,
      totalSalesWritten: 250,
      notes: [],
    };

    const text = fuelGeminiResultToSalesText(result);
    expect(text).toContain("PMS-1");
    expect(text).toContain("Tank Petrol deepstick opening 4000 closing 3800");
    expect(text).toContain("Till amounts: 500 + 250");
    expect(text).toContain("Cash: 100");
  });
});

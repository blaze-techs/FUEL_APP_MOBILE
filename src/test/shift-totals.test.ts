import { describe, expect, it } from "vitest";
import {
  shiftPosSales,
  shiftPumpSales,
  shiftTotals,
} from "@/react-app/lib/shift-totals";
import { entryRevenue } from "@/react-app/lib/chatbot-actions";

const pump = (salesL: number, price: number) => ({
  id: "1",
  salesL,
  salesKsh: salesL * price,
});

describe("shift totals count every litre once", () => {
  // Exactly what SalesTracking.saveSalesData writes: petrol/diesel twice.
  const petrol = [pump(500, 180)];
  const diesel = [pump(300, 170)];
  const saved = {
    pmsPumps: petrol,
    agoPumps: diesel,
    fuelPumpsByType: { petrol, diesel, kerosene: [pump(10, 150)] },
  };

  it("does not add the legacy copy of petrol and diesel", () => {
    expect(shiftTotals(saved)).toMatchObject({ amount: 142500, litres: 810 });
    expect(entryRevenue(saved)).toBe(142500);
  });

  it("still reads old records that only have the legacy lists", () => {
    expect(shiftTotals({ pmsPumps: petrol, agoPumps: diesel }).amount).toBe(
      141000,
    );
    expect(
      shiftPumpSales({ pmsPumps: petrol, fuelPumpsByType: { diesel } }),
    ).toEqual({
      petrol: { amount: 90000, litres: 500 },
      diesel: { amount: 51000, litres: 300 },
    });
  });

  it("counts POS sales once, by canonical fuel", () => {
    const posSales = {
      pmsAmount: 3600,
      pmsLitres: 20,
      agoAmount: 0,
      agoLitres: 0,
      byTypeAmount: { "Super Petrol": 3600, Kerosene: 1500 },
      byTypeLitres: { "Super Petrol": 20, Kerosene: 10 },
    };
    expect(shiftPosSales({ posSales })).toEqual({
      petrol: { amount: 3600, litres: 20 },
      kerosene: { amount: 1500, litres: 10 },
    });
    expect(
      shiftTotals({ posSales: { pmsAmount: 900, pmsLitres: 5 } }),
    ).toMatchObject({ amount: 900, litres: 5 });
  });

  it("treats POS fuel as part of the metered litres, not extra", () => {
    const posSales = {
      byTypeAmount: { "Super Petrol": 3600 },
      byTypeLitres: { "Super Petrol": 20 },
    };
    expect(shiftTotals({ ...saved, posSales }).amount).toBe(142500);
    // Meters not saved yet: the POS sale is all we know about.
    expect(shiftTotals({ pmsPumps: [pump(0, 180)], posSales })).toMatchObject({
      amount: 3600,
      litres: 20,
    });
  });

  it("is zero for an empty or malformed shift", () => {
    expect(shiftTotals(undefined)).toMatchObject({ amount: 0, litres: 0 });
    expect(
      shiftTotals({ fuelPumpsByType: { petrol: null }, posSales: {} }).amount,
    ).toBe(0);
  });
});

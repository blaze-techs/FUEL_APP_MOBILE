import { describe, expect, it } from "vitest";
import {
  mergeScannedPumps,
  type PumpRow,
} from "@/react-app/lib/sales-scan-apply";

const row = (over: Partial<PumpRow> = {}): PumpRow => ({
  id: "PMS-1",
  openingKsh: 1000,
  closingKsh: 1500,
  openingL: 100,
  closingL: 160,
  salesL: 60,
  salesKsh: 500,
  ...over,
});

const makeId = (code: string, index: number) => `${code}-${index}`;

describe("mergeScannedPumps", () => {
  it("creates a row when the operator assigned a fuel type and nothing matched", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "1",
          fuelType: "petrol",
          openingReading: 1234567,
          closingReading: 1240000,
          openingLitres: 45678,
          closingLitres: 45890,
        },
      ],
      working: { petrol: [], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.created).toBe(1);
    expect(result.unmatched).toEqual([]);
    expect(result.working.petrol).toHaveLength(1);
    expect(result.working.petrol[0]).toMatchObject({
      id: "1",
      name: "1",
      openingKsh: 1234567,
      closingKsh: 1240000,
      openingL: 45678,
      closingL: 45890,
      salesKsh: 5433,
      salesL: 212,
    });
  });

  it("preserves a photographed physical pump label on a matched row", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "Pump C Petrol",
          fuelType: "petrol",
          openingReading: 1000,
          closingReading: 2000,
          openingLitres: 100,
          closingLitres: 150,
        },
      ],
      working: { petrol: [row()], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.matched).toBe(1);
    expect(result.working.petrol[0]).toMatchObject({
      id: "PMS-1",
      name: "Pump C Petrol",
    });
  });

  it("refuses to guess a fuel type when none was assigned", () => {
    const result = mergeScannedPumps({
      pumps: [{ name: "1", fuelType: null, openingReading: 1234567 }],
      working: { petrol: [], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.created).toBe(0);
    expect(result.working.petrol).toHaveLength(0);
    expect(result.working.diesel).toHaveLength(0);
    expect(result.unmatched).toHaveLength(1);
  });

  it("updates an existing row instead of duplicating it", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "PMS-1",
          fuelType: "petrol",
          openingReading: 1000,
          closingReading: 2000,
          openingLitres: 100,
          closingLitres: 250,
        },
      ],
      working: { petrol: [row()], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.created).toBe(0);
    expect(result.matched).toBe(1);
    expect(result.working.petrol).toHaveLength(1);
    expect(result.working.petrol[0].closingKsh).toBe(2000);
    expect(result.working.petrol[0].salesKsh).toBe(500);
  });

  it("matches by opening meter when the sheet carries no pump id", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "",
          fuelType: "petrol",
          openingReading: 1000,
          closingReading: 1800,
          openingLitres: 100,
          closingLitres: 150,
        },
      ],
      working: { petrol: [row()], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.matched).toBe(1);
    expect(result.created).toBe(0);
    expect(result.working.petrol[0].closingKsh).toBe(1800);
  });

  it("keeps the locked opening counter of a previous shift", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "PMS-1",
          fuelType: "petrol",
          openingReading: 999999,
          closingReading: 2000,
          openingLitres: 999999,
          closingLitres: 250,
        },
      ],
      working: { petrol: [row()], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      continuityLocked: true,
      makeId,
    });

    expect(result.working.petrol[0].openingKsh).toBe(1000);
    expect(result.working.petrol[0].salesKsh).toBe(500);
    expect(result.unmatched[0]).toMatch(/backward/i);
  });

  it("does not touch rows of other fuel types", () => {
    const dieselRow = row({ id: "AGO-1", openingKsh: 5000 });
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "1",
          fuelType: "petrol",
          openingReading: 1,
          closingReading: 11,
          openingLitres: 1,
          closingLitres: 11,
        },
      ],
      working: { petrol: [], diesel: [dieselRow] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.working.diesel).toEqual([dieselRow]);
    expect(result.working.petrol).toHaveLength(1);
  });

  it("accepts a fuel type the station has not configured yet", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "1",
          fuelType: "kerosene",
          openingReading: 10,
          closingReading: 40,
          openingLitres: 10,
          closingLitres: 40,
        },
      ],
      working: { petrol: [] },
      fuelTypes: ["petrol"],
      makeId,
    });

    expect(result.created).toBe(1);
    expect(result.working.kerosene).toHaveLength(1);
    expect(result.working.kerosene[0].salesKsh).toBe(30);
  });
  it("does not apply a row with missing counter values or invent zero readings", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "PMS-2",
          fuelType: "petrol",
          openingReading: 1000,
          closingReading: 1500,
          openingLitres: null,
          closingLitres: 125,
        },
      ],
      working: { petrol: [], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.created).toBe(0);
    expect(result.matched).toBe(0);
    expect(result.working.petrol).toHaveLength(0);
    expect(result.unmatched[0]).toMatch(/missing/i);
  });

  it("rejects backward meter counters instead of converting them to positive sales", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "PMS-3",
          fuelType: "petrol",
          openingReading: 2000,
          closingReading: 1500,
          openingLitres: 200,
          closingLitres: 190,
        },
      ],
      working: { petrol: [], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      makeId,
    });

    expect(result.created).toBe(0);
    expect(result.unmatched[0]).toMatch(/backward/i);
    expect(result.working.petrol).toHaveLength(0);
  });

  it("sources missing opening counters from the locked prior shift by stable meter ID", () => {
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "PMS-1",
          fuelType: "petrol",
          openingReading: null,
          closingReading: 2000,
          openingLitres: null,
          closingLitres: 150,
        },
      ],
      working: { petrol: [row()], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      continuityLocked: true,
      makeId,
    });

    expect(result.matched).toBe(1);
    expect(result.unmatched).toEqual([]);
    expect(result.working.petrol[0]).toMatchObject({
      openingKsh: 1500,
      closingKsh: 2000,
      openingL: 160,
      closingL: 150,
      salesKsh: 500,
      salesL: -10,
    });
  });
  it("matches a legacy saved meter by its photographed name when its stored ID differs", () => {
    const legacy = row({ id: "PMS-1-1-abcd", name: "PMS-1" });
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "PMS-1",
          fuelType: "petrol",
          openingReading: null,
          closingReading: 2000,
          openingLitres: null,
          closingLitres: 150,
        },
      ],
      working: { petrol: [legacy], diesel: [] },
      fuelTypes: ["petrol", "diesel"],
      continuityLocked: true,
      makeId,
    });

    expect(result.matched).toBe(1);
    expect(result.unmatched).toEqual([]);
    expect(result.working.petrol[0].id).toBe("PMS-1-1-abcd");
    expect(result.working.petrol[0].salesKsh).toBe(1000);
  });
});

import { describe, expect, it } from "vitest";
import {
  bookStock,
  dailyUse,
  readingsFromShifts,
} from "@/react-app/lib/tank-book";

const shift = (dip: number | null, sold: number, delivered = 0) => ({
  fuelPumpsByType: { diesel: [{ salesL: sold, salesKsh: sold * 190 }] },
  shiftClose: { dips: { diesel: { closing: dip, delivered } } },
});
const history = {
  "2026-06-01_Day": shift(5_000, 100),
  "2026-06-01_Night": shift(4_850, 150),
  "2026-06-02_Day": shift(9_600, 200, 5_000),
  "2026-06-02_Night": shift(null, 300),
};

describe("tank book", () => {
  it("is the last dipstick, plus deliveries, minus sales", () => {
    expect(bookStock(history, []).diesel).toEqual({
      litres: 9_300,
      since: "2026-06-02_Day",
      sold: 300,
      delivered: 0,
    });
    const tanker = {
      date: "2026-06-03",
      time: "10:00",
      fuelType: "AGO",
      quantity: 8_000,
    };
    expect(bookStock(history, [tanker]).diesel.litres).toBe(17_300);
  });
  it("starts from a typed reading when no shift has a dipstick", () => {
    const typed = {
      fuelType: "petrol",
      date: "2026-06-01T10:00:00",
      measuredLevel: 3_000,
    } as never;
    expect(bookStock(history, [], [typed]).petrol).toMatchObject({
      litres: 3_000,
      since: "2026-06-01_Day",
    });
  });
  it("turns each dipstick into a reading with its difference", () => {
    const r = readingsFromShifts(history, []);
    expect(r.map((x) => [x.measuredLevel, x.expectedLevel])).toEqual([
      [9_600, 9_650],
      [4_850, 4_850],
      [5_000, 0],
    ]);
    expect(r[0].variance).toBe(-50);
  });
  it("counts a tanker once when it is on the page and in Deliveries", () => {
    const tanker = {
      date: "2026-06-02",
      time: "09:00",
      fuelType: "Diesel",
      quantity: 5_000,
    };
    expect(readingsFromShifts(history, [tanker])[0].expectedLevel).toBe(9_650);
  });
  it("knows the litres sold a day", () => {
    expect(dailyUse(history).diesel).toBe(375);
  });
});

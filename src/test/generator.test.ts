import { describe, expect, it } from "vitest";
import {
  closestPreset,
  DS20X5S,
  forecast,
  fromFile,
  lastLevel,
  newGenerator,
  outageHours,
  presetsFor,
  refuelMismatch,
  stretches,
  tankFromRefuels,
  totals,
  type Fueling,
  type Reading,
} from "@/react-app/lib/generator";

const read = (at: string, pct: number, d: Partial<Reading> = {}): Reading => ({
  id: at,
  at,
  pct,
  meter: null,
  note: "",
  ...d,
});
const fill = (
  at: string,
  before: number,
  after: number,
  litres: number,
): Fueling => ({
  id: `f${at}`,
  at,
  before,
  after,
  litres,
  price: 200,
  note: "",
});
const gen = (d: object) => newGenerator({ ...DS20X5S, tankL: 50, ...d });

describe("generator runtime", () => {
  it("gives the same forecast as the dashboard it replaces", () => {
    // 78% down to 20% of 46.88 L at 2.45 L/h and Ksh 234.10: 11h 05m
    const f = forecast({
      pct: 78,
      target: 20,
      tankL: 46.88,
      rate: 2.45,
      price: 234.1,
      from: "2026-11-28T12:59",
    });
    expect(f.litres).toBe(27.19);
    expect(f.hours).toBeCloseTo(11.098, 2);
    expect(f.stop).toEqual(new Date("2026-11-29T00:05"));
    expect(f.cost).toBeCloseTo(6365.3, 0);
  });

  it("has no time left at or below the target", () => {
    const f = forecast({
      pct: 15,
      target: 20,
      tankL: 50,
      rate: 2,
      price: 1,
      from: "2026-11-28T12:00",
    });
    expect([f.litres, f.hours]).toEqual([0, 0]);
  });

  it("takes the newest level, also from a refuel", () => {
    const g = gen({
      readings: [read("2026-11-01T08:00", 40)],
      fuelings: [fill("2026-11-02T08:00", 30, 90, 30)],
    });
    expect(lastLevel(g)).toMatchObject({ pct: 90, from: "refuel" });
    expect(lastLevel(gen({}))).toBeNull();
  });

  it("does not call standing still a low burn", () => {
    const g = gen({
      readings: [read("2026-11-01T08:00", 80), read("2026-11-03T08:00", 70)],
    });
    const last = stretches(g)[1];
    expect(last.used).toBe(5);
    expect(last.burn).toBeNull();
    // 5 L at the 2.45 L/h it is set to, not the 48 hours on the clock.
    expect([last.hours, last.hoursFrom]).toEqual([2.04, "load"]);
  });

  it("uses the hour meter, also across a refuel", () => {
    const g = gen({
      readings: [
        read("2026-11-01T08:00", 80, { meter: 100 }),
        read("2026-11-03T08:00", 70, { meter: 110 }),
      ],
      fuelings: [fill("2026-11-02T08:00", 50, 90, 20)],
    });
    const rows = stretches(g);
    // 30% before the refuel and 20% after it: 25 L in 10 h
    expect(rows.map((r) => r.used)).toEqual([null, 15, 10]);
    expect(rows[2]).toMatchObject({ hours: 10, hoursFrom: "meter", burn: 2.5 });
    expect(rows[2].load?.pct).toBe(50);
  });

  it("uses logged power cuts, or the clock when it ran all the time", () => {
    const g = gen({
      readings: [
        read("2026-11-01T08:00", 80),
        read("2026-11-02T08:00", 70),
        read("2026-11-02T10:00", 60, { ran: true }),
      ],
    });
    const cuts = [
      {
        date: "2026-11-01",
        startTime: "18:00",
        durationMin: 120,
        generatorRan: true,
      },
      {
        date: "2026-11-01",
        startTime: "21:00",
        durationMin: 60,
        generatorRan: false,
      },
    ];
    const rows = stretches(g, cuts);
    expect(rows[1]).toMatchObject({ hours: 2, hoursFrom: "cuts", burn: 2.5 });
    expect(rows[2]).toMatchObject({ hours: 2, hoursFrom: "clock", burn: 2.5 });
    expect(
      outageHours(
        cuts,
        +new Date("2026-11-01T19:00"),
        +new Date("2026-11-02T00:00"),
      ),
    ).toBe(1);
  });

  it("notices a gauge that rose with no refuel logged", () => {
    const g = gen({
      readings: [read("2026-11-01T08:00", 40), read("2026-11-02T08:00", 60)],
    });
    expect(stretches(g)[1]).toMatchObject({ used: 0, rose: 10, hours: null });
  });

  it("works out the tank from all refuels, not the last one", () => {
    const list = [
      fill("2026-11-01T08:00", 20, 80, 30),
      fill("2026-11-02T08:00", 50, 90, 22),
      fill("2026-11-03T08:00", 88, 90, 9),
    ];
    expect(tankFromRefuels(list)).toEqual({ litres: 52, refuels: 2 });
    expect(tankFromRefuels([])).toBeNull();
    expect(refuelMismatch(list[0], 50)).toBeNull();
    expect(refuelMismatch(fill("x", 20, 80, 40), 50)).toBe(10);
  });

  it("scales the presets to the size, and finds the nearest load", () => {
    expect(presetsFor(20)).toEqual(DS20X5S.presets);
    expect(presetsFor(40)[3].rate).toBe(9);
    expect(closestPreset(3.1, DS20X5S.presets).pct).toBe(75);
  });

  it("adds up a period", () => {
    const g = gen({
      readings: [
        read("2026-11-01T08:00", 80, { meter: 0 }),
        read("2026-11-02T08:00", 60, { meter: 4 }),
      ],
      fuelings: [fill("2026-10-30T08:00", 10, 80, 35)],
    });
    expect(totals(g, stretches(g), "2026-11-01", "2026-11-30")).toEqual({
      litres: 0,
      cost: 0,
      used: 10,
      hours: 4,
      burn: 2.5,
    });
  });

  it("reads the file of the earlier dashboard once", () => {
    const file = {
      tankCapacityLiters: 48,
      activeBurnRateLhr: 3.4,
      targetGaugePct: 25,
      fuelingLogs: [
        {
          id: "a",
          fueledAt: "2026-11-28T11:00",
          beforePct: 20,
          afterPct: 78,
          liters: 27,
          pricePerLiter: 234.1,
        },
      ],
      timedReadings: [
        {
          id: "b",
          recordedAt: "2026-11-28T13:00",
          gaugePct: 70,
          engineHours: 2,
          autoCalculatedEngineHrs: true,
          note: "ok [Recalc: 50% Load]",
        },
        {
          id: "c",
          recordedAt: "2026-11-28T15:00",
          gaugePct: 60,
          engineHours: 142.5,
        },
      ],
    };
    const one = fromFile(file, newGenerator());
    expect(one.added).toBe(3);
    expect(one.generator).toMatchObject({ tankL: 48, rate: 3.4, target: 25 });
    expect(one.generator.readings.map((r) => [r.meter, r.note])).toEqual([
      [null, "ok"],
      [142.5, ""],
    ]);
    const two = fromFile(file, { ...one.generator, tankL: 50 });
    expect([two.added, two.generator.tankL]).toEqual([0, 50]);
  });
});

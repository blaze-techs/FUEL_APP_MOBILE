import { describe, expect, it } from "vitest";
import {
  addDay,
  ahead,
  byDay,
  byWeekday,
  changeOf,
  rangeBefore,
} from "@/react-app/lib/trends";

describe("trends", () => {
  it("adds both shifts and the shop of one day", () => {
    expect(
      byDay(
        [
          { date: "2027-01-02", amount: 100, litres: 1 },
          { date: "2027-01-01", amount: 50, litres: 2 },
          { date: "2027-01-01", amount: 25, litres: 3 },
        ],
        [{ date: "2027-01-01", amount: 5 }],
      ),
    ).toEqual([
      { date: "2027-01-01", fuel: 75, litres: 5, shop: 5 },
      { date: "2027-01-02", fuel: 100, litres: 1, shop: 0 },
    ]);
  });

  it("compares with just as many days", () => {
    expect(rangeBefore("2027-01-01", "2027-01-07")).toEqual({
      from: "2026-12-25",
      to: "2026-12-31",
      days: 7,
    });
    expect(changeOf(110, 100)).toBeCloseTo(10);
    expect(changeOf(110, 0)).toBeNull();
  });

  it("looks ahead from the same weekday, and says when it cannot", () => {
    const d = (date: string, fuel: number) => ({
      date,
      fuel,
      litres: 0,
      shop: 0,
    });
    // Two Saturdays and one Sunday before Friday 1 January 2027.
    const list = ahead(
      [d("2026-12-19", 100), d("2026-12-26", 300), d("2026-12-27", 900)],
      "2027-01-01",
      2,
    );
    expect(list[0]).toEqual({
      date: "2027-01-02",
      expected: 200,
      low: 100,
      high: 300,
      from: 2,
    });
    expect(list[1]).toEqual({ date: "2027-01-03", expected: null });
    expect(addDay("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("averages a weekday over the days that have a record", () => {
    const sat = byWeekday([
      { date: "2026-12-19", fuel: 10, litres: 0, shop: 0 },
      { date: "2026-12-26", fuel: 20, litres: 0, shop: 10 },
    ]).find((w) => w.name === "Saturday");
    expect(sat).toMatchObject({ days: 2, average: 20 });
  });
});

import { afterEach, describe, expect, it } from "vitest";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";
import {
  cappedAtEpra,
  followsEpra,
  notEpra,
  onPriceQuestion,
  setEpraNow,
  withEpra,
} from "@/react-app/lib/epra-guard";

const prices = { petrol: 229.9, diesel: 231.1, kerosene: 201.67 };
const fuel = (id: string, name: string, price: number, o = {}) =>
  ({ id, name, price, active: true, ...o }) as CustomFuelType;
const list = [
  fuel("p", "Super Petrol", 229.9, { source: "auto" }),
  fuel("d", "Diesel", 231.1, { source: "auto" }),
  fuel("v", "V-Power", 250, { source: "user" }),
];
const withPrice = (id: string, price: number) =>
  list.map((f) => (f.id === id ? { ...f, price } : f));
let stop = () => {};
const answer = (a: "epra" | "mine" | null) => {
  const asked: number[] = [];
  stop = onPriceQuestion((q) => {
    asked.push(...q.rows.map((r) => r.price));
    q.answer(a);
  });
  return asked;
};
const open = () =>
  setEpraNow({
    stationId: "s",
    town: "Lodwar",
    prices,
    validFrom: "2026-12-15",
    validTo: "2099-01-14",
  });
afterEach(() => {
  stop();
  setEpraNow(null);
});

describe("EPRA's price comes first", () => {
  it("asks before another price is saved, and puts EPRA's in its place", async () => {
    open();
    const asked = answer("epra");
    const out = await withEpra(list, withPrice("d", 210), "s");
    expect(asked).toEqual([210]);
    expect(out![1]).toMatchObject({ price: 231.1, source: "auto" });
  });
  it("lets the owner sell for less until the next prices, never for more", async () => {
    open();
    answer("mine");
    const low = (await withEpra(list, withPrice("d", 210), "s"))!;
    expect(low[1]).toMatchObject({
      price: 210,
      source: "user",
      keptUntil: "2099-01-14",
    });
    expect(notEpra(low, prices)).toEqual([]);
    const high = (await withEpra(list, withPrice("d", 240), "s"))!;
    expect(high[1].price).toBe(231.1);
  });
  it("saves nothing when the person cancels", async () => {
    open();
    answer(null);
    expect(await withEpra(list, withPrice("p", 200), "s")).toBeNull();
  });
  it("does not ask about other fuels, other stations, or other changes", async () => {
    open();
    const asked = answer("epra");
    expect((await withEpra(list, withPrice("v", 260), "s"))![2].price).toBe(
      260,
    );
    expect((await withEpra(list, withPrice("d", 1), "other"))![1].price).toBe(
      1,
    );
    await withEpra(
      list,
      list.map((f) => ({ ...f, pumpCount: 4 })),
      "s",
    );
    expect(asked).toEqual([]);
  });
  it("finds prices nobody agreed to, and which may change by themselves", () => {
    const odd = [
      fuel("p", "PMS", 180),
      fuel("d", "AGO", 210, { source: "user" }),
      fuel("k", "Kerosene", 230, { source: "user" }),
    ];
    const rows = notEpra(odd, prices);
    expect(rows.map((r) => r.id)).toEqual(["p", "d", "k"]);
    expect(
      rows
        .filter((r) =>
          followsEpra(
            odd.find((f) => f.id === r.id)!,
            r.official,
          ),
        )
        .map((r) => r.id),
    ).toEqual(["p", "k"]);
  });
  it("caps what runs with nobody watching", () => {
    const r = cappedAtEpra(
      [fuel("p", "Petrol", 300), fuel("d", "Diesel", 200)],
      prices,
    );
    expect(r.list.map((f) => f.price)).toEqual([229.9, 200]);
    expect(r.capped).toEqual(["Petrol"]);
  });
});

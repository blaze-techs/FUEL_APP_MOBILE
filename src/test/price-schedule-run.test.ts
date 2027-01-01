import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDueSchedules,
  getDuePriceSchedules,
} from "@/react-app/lib/price-schedule";
import { changeFuelList, withPrice } from "@/react-app/lib/station-fuel-list";
import { onFuelListChange } from "@/react-app/lib/fuel-interlink-bus";
import { boardFromFuelList } from "@/react-app/lib/price-board-sync";
import { compressJson } from "@/react-app/lib/compression";

const store = vi.hoisted(() => new Map<string, any>());
vi.mock("@/react-app/lib/cloud-storage-service", () => ({
  default: {
    getStationAuthoritative: async (k: string) =>
      structuredClone(store.get(k) ?? null),
    get: async (k: string) => structuredClone(store.get(k) ?? null),
    set: async (k: string, v: unknown) => {
      await new Promise((r) => setTimeout(r, 1));
      store.set(k, structuredClone(v));
    },
  },
}));

const NOW = new Date("2027-01-05T06:00:20Z");
const fuel = (id: string, name: string, price: number, over = {}) =>
  ({ id, name, code: id.toUpperCase(), price, active: true, ...over }) as any;
const plan = (id: string, name: string, price: number, at: string, over = {}) =>
  ({
    id,
    fuelType: name,
    label: name,
    price,
    effectiveOn: at,
    status: "pending",
    createdAt: at,
    verificationConfirmedAt: at,
    ...over,
  }) as any;

describe("scheduled prices", () => {
  it("applies a due change, whatever the fuel is called in the list", () => {
    const r = applyDueSchedules(
      [plan("s", "Super Petrol", 230, "2027-01-05T06:00:00Z")],
      [fuel("pms", "PMS (Petrol)", 220), fuel("ago", "Diesel", 210)],
      NOW,
    );
    expect(r.list.map((f) => [f.price, f.source])).toEqual([
      [230, "scheduled"],
      [210, undefined],
    ]);
    expect(r.schedules[0]).toMatchObject({
      status: "applied",
      appliedAt: NOW.toISOString(),
      appliedFromPrice: 220,
      appliedToPrice: 230,
    });
  });

  it("lets the latest of several changes decide", () => {
    const r = applyDueSchedules(
      [
        plan("b", "Diesel", 232, "2027-01-05T05:00:00Z"),
        plan("a", "Diesel", 231, "2027-01-05T04:00:00Z"),
      ],
      [fuel("ago", "Diesel", 210)],
      NOW,
    );
    expect(r.list[0].price).toBe(232);
  });

  it("leaves the price alone when a change is over a day late or has no fuel", () => {
    const list = [fuel("ago", "Diesel", 210)];
    const r = applyDueSchedules(
      [
        plan("old", "Diesel", 190, "2026-11-01T06:00:00Z"),
        plan("gone", "Kerosene", 190, "2027-01-05T06:00:00Z"),
      ],
      list,
      NOW,
    );
    expect(r.list).toBe(list);
    expect(r.schedules.map((s) => s.status)).toEqual(["missed", "missed"]);
  });

  it("waits for the time and ignores cancelled or unconfirmed changes", () => {
    const at = "2027-01-05T06:00:00Z";
    expect(
      getDuePriceSchedules(
        [
          plan("later", "Diesel", 1, "2027-01-05T06:01:00Z"),
          plan("off", "Diesel", 1, at, { status: "cancelled" }),
          plan("no", "Diesel", 1, at, { verificationConfirmedAt: undefined }),
          plan("old2fa", "Diesel", 1, at, {
            verificationConfirmedAt: undefined,
            mfaVerifiedAt: at,
          }),
        ],
        NOW,
      ).map((s) => s.id),
    ).toEqual(["old2fa"]);
  });

  it("keeps a short schedule list out of reach of the old database job", () => {
    const rows = [{ id: "s", status: "pending" }];
    expect(Array.isArray(compressJson(rows))).toBe(true);
    expect(Array.isArray(compressJson(rows, true))).toBe(false);
  });
});

describe("one fuel list for every screen", () => {
  beforeEach(() => store.clear());

  it("starts from the saved list, so changes made together are all kept", async () => {
    store.set("fuel_types_config", [
      fuel("p", "Petrol", 1),
      fuel("d", "Diesel", 2),
    ]);
    const seen: number[][] = [];
    const stop = onFuelListChange((p) => seen.push(p.list.map((f) => f.price)));
    await Promise.all([
      changeFuelList("st", (l) => withPrice(l, "Super Petrol", 230, "user")),
      changeFuelList("st", (l) => withPrice(l, "AGO", 231, "user")),
    ]);
    stop();
    expect(store.get("fuel_types_config").map((f: any) => f.price)).toEqual([
      230, 231,
    ]);
    expect(seen.at(-1)).toEqual([230, 231]);
  });

  it("never blanks the screens when nothing is saved yet", async () => {
    const seen = vi.fn();
    const stop = onFuelListChange(seen);
    await changeFuelList("st", (l) => withPrice(l, "Diesel", 5, "user"));
    stop();
    expect(seen).not.toHaveBeenCalled();
    expect(store.has("fuel_types_config")).toBe(false);
  });

  it("prices a fuel that has no standard name", () => {
    const list = [fuel("b20", "Biodiesel B20", 1), fuel("d", "Diesel", 2)];
    expect(withPrice(list, "Diesel", 9, "user").map((f) => f.price)).toEqual([
      1, 9,
    ]);
    expect(
      withPrice(list, "Biodiesel B20", 9, "user").map((f) => f.price),
    ).toEqual([9, 2]);
  });
});

describe("the Price Board follows the fuel list", () => {
  const row = (id: string, fuelType: string, price: number, over = {}) =>
    ({ id, fuelType, price, isActive: true, ...over }) as any;

  it("adds, updates and removes rows", () => {
    const out = boardFromFuelList(
      [row("1", "Super Petrol", 200), row("2", "Kerosene", 150)],
      [fuel("p", "PMS", 230), fuel("d", "Diesel", 231)],
      "KSh",
      NOW,
    );
    expect(out.map((r) => [r.fuelType, r.price])).toEqual([
      ["Super Petrol", 230],
      ["Diesel", 231],
    ]);
    expect(
      boardFromFuelList(
        out,
        [fuel("p", "PMS", 230), fuel("d", "Diesel", 231)],
        "KSh",
      ),
    ).toBe(out);
  });

  it("remembers what is hidden, and hides a fuel that is switched off", () => {
    const fuels = [fuel("p", "Petrol", 230), fuel("d", "Diesel", 231)];
    const hidden = [
      row("1", "Petrol", 230, { hidden: true }),
      row("2", "Diesel", 231),
    ];
    const a = boardFromFuelList(hidden, fuels, "KSh");
    expect(a.map((r) => r.isActive)).toEqual([false, true]);
    const off = boardFromFuelList(
      a,
      [fuels[0], { ...fuels[1], active: false }],
      "KSh",
    );
    expect(off[1].isActive).toBe(false);
    expect(boardFromFuelList(off, fuels, "KSh")[1].isActive).toBe(true);
  });

  it("keeps a price for each gas cylinder", () => {
    const out = boardFromFuelList(
      [row("6", "LPG", 1200), row("13", "LPG", 2600)],
      [fuel("g", "LPG", 200)],
      "KSh",
    );
    expect(out.map((r) => r.price)).toEqual([1200, 2600]);
  });
});

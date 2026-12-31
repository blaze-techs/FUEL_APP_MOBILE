import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, any>();
let table: any[] = [];
let tableFails = false;
vi.mock("@/react-app/lib/cloud-storage-service", () => {
  const s = {
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: unknown) => {
      store.set(k, v);
    }),
    getCached: vi.fn(() => null),
    subscribe: vi.fn(() => () => {}),
  };
  return { cloudStorageService: s, default: s };
});
vi.mock("@/supabase/client", () => {
  const supabase = {
    from: (name: string) => {
      const q: any = {};
      for (const m of ["select", "eq", "gte", "lt", "order"]) q[m] = () => q;
      q.range = async (a: number, b: number) =>
        tableFails
          ? { data: null, error: new Error("offline") }
          : {
              data: (name === "products"
                ? [{ id: "oil", cost_price: 300 }]
                : table
              ).slice(a, b + 1),
              error: null,
            };
      return q;
    },
  };
  return { supabase, getSupabaseClient: () => supabase, default: supabase };
});

import {
  archiveShopSales,
  loadShopSales,
  monthsBetween,
  shopLineOf,
  sumShopSales,
} from "@/react-app/lib/shop-sales";
import { shiftForTime } from "@/react-app/lib/dates";
import { foldRepeats } from "@/react-app/lib/stock-repeats";
import { daysSinceBackup } from "@/react-app/lib/cloud-backup";

const sale = (id: string, at: string, ...items: any[]) => ({
  id,
  timestamp: at,
  totalVat: 160,
  items,
});
const fuel = { fuelType: "Diesel", total: 580, vatCategory: "A" };
const shop = { name: "Oil", total: 580, vatCategory: "A" };

beforeEach(() => {
  store.clear();
  table = [];
  tableFails = false;
});

describe("shift of a sale", () => {
  it.each([
    ["2026-12-31T06:00:00", "2026-12-31", "Day"],
    ["2026-12-31T13:59:00", "2026-12-31", "Day"],
    ["2026-12-31T14:00:00", "2026-12-31", "Night"],
    ["2026-12-31T23:59:00", "2026-12-31", "Night"],
    ["2027-01-01T00:00:00", "2026-12-31", "Night"],
    ["2027-01-01T05:59:00", "2026-12-31", "Night"],
  ])("%s is %s %s", (at, date, shift) => {
    expect(shiftForTime(new Date(at))).toEqual({ date, shift });
  });
});

describe("shop sales", () => {
  it("takes only the goods, with their share of the VAT", () => {
    expect(shopLineOf(sale("a", "2026-12-30T10:00:00", fuel, shop))).toEqual({
      at: "2026-12-30T10:00:00",
      amount: 580,
      vat: 80,
    });
    expect(shopLineOf(sale("b", "2026-12-30T10:00:00", fuel))).toBeNull();
  });

  it("keeps sales after the till has dropped them, once each", async () => {
    const old = sale("old", "2026-11-30T10:00:00", shop);
    const recent = sale("new", "2026-12-30T10:00:00", shop);
    await archiveShopSales([recent, old], "s");
    await archiveShopSales([recent], "s");
    store.set("pos_transactions", [recent]);
    const r = await loadShopSales("s", "2026-11-01", "2026-12-31");
    expect(r.sales.map((s) => s.id).sort()).toEqual(["new", "old"]);
    expect(sumShopSales(r.sales).amount).toBe(1160);
  });

  it("puts a sale after midnight on the night shift's day", async () => {
    store.set("pos_transactions", [sale("x", "2027-01-01T02:00:00", shop)]);
    expect(
      (await loadShopSales("s", "2026-12-31", "2026-12-31")).sales,
    ).toHaveLength(1);
    expect(
      (await loadShopSales("s", "2027-01-01", "2027-01-01")).sales,
    ).toHaveLength(0);
  });

  it("reads a bare date as that day", async () => {
    store.set("pos_transactions", [
      { id: "d", date: "2026-12-30", items: [shop] },
    ]);
    expect(
      (await loadShopSales("s", "2026-12-30", "2026-12-30")).sales,
    ).toHaveLength(1);
  });

  it("adds enhanced till sales with cost, leaving out pumped fuel", async () => {
    table = [
      {
        id: "e",
        created_at: "2026-12-30T10:00:00",
        total_amount: 1950,
        tax_amount: 0,
        sale_items: [
          {
            product_id: "oil",
            product_name: "Diesel engine oil",
            quantity: 2,
            total_amount: 900,
          },
          {
            product_id: "z",
            product_name: "Snack",
            quantity: 1,
            total_amount: 50,
          },
          {
            product_id: "f",
            product_name: "Super Petrol",
            quantity: 5,
            total_amount: 1000,
          },
        ],
      },
    ];
    const { sales } = await loadShopSales("s", "2026-12-30", "2026-12-30");
    expect(sales[0]).toMatchObject({ amount: 950, cost: 600, uncosted: 50 });
  });

  it("reads more than one page and admits when it could not read", async () => {
    table = Array.from({ length: 1201 }, (_, i) => ({
      id: `e${i}`,
      created_at: "2026-12-30T10:00:00",
      total_amount: 10,
      sale_items: [],
    }));
    const full = await loadShopSales("s", "2026-12-30", "2026-12-30");
    expect(full.sales).toHaveLength(1201);
    expect(full.incomplete).toBe(false);
    tableFails = true;
    expect(
      (await loadShopSales("s", "2026-12-30", "2026-12-30")).incomplete,
    ).toBe(true);
  });

  it("lists months across a year end", () => {
    expect(monthsBetween("2026-11-15", "2027-01-02")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
  });
});

describe("repeated stock entries", () => {
  const row = (id: string, s: number, from = 0, to = 20) => ({
    id,
    product_id: "p",
    transaction_type: "adjustment_in",
    previous_quantity: from,
    new_quantity: to,
    created_at: new Date(1_800_000_000_000 + s * 1000).toISOString(),
  });
  it("folds copies written together and keeps real movements", () => {
    const out = foldRepeats([
      row("d", 600),
      row("c", 5, 20, 25),
      row("b", 1),
      row("a", 0),
    ]);
    expect(out.map((r) => [r.id, r.repeats])).toEqual([
      ["d", 1],
      ["c", 1],
      ["b", 2],
    ]);
  });
});

describe("backup reminder", () => {
  it("counts whole days, and knows when there was none", () => {
    const now = Date.parse("2026-12-31T00:00:00Z");
    expect(daysSinceBackup({ at: "2026-12-01T00:00:00Z" }, now)).toBe(30);
    expect(daysSinceBackup({}, now)).toBeNull();
  });
});

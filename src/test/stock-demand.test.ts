import { describe, expect, it } from "vitest";
import { isLow } from "@/react-app/components/StockForms";
import { demandOf } from "@/react-app/lib/stock-demand";

const now = new Date("2026-06-30T12:00:00Z").getTime();
const product = (id: string, stock: number, more = {}) => ({
  id,
  name: id,
  stock_quantity: stock,
  reorder_level: 5,
  cost_price: 10,
  created_at: "2025-01-01T00:00:00Z",
  ...more,
});
const sale = (product_id: string, n: number, day: number, type = "sale") => ({
  id: `${product_id}${day}${type}`,
  product_id,
  quantity_change: -n,
  previous_quantity: 100 - day,
  new_quantity: 100 - day - n,
  transaction_type: type,
  created_at: new Date(now - day * 86_400_000).toISOString(),
});

describe("stock demand", () => {
  const rows = demandOf(
    [
      product("fast", 20),
      product("empty", 0),
      product("still", 50),
      product("new", 30, { created_at: "2026-06-25T12:00:00Z" }),
      product("off", 0, { is_active: false }),
    ],
    [
      sale("fast", 60, 2),
      sale("fast", 60, 9),
      sale("fast", 500, 40),
      sale("still", 9, 3, "wastage"),
      sale("new", 10, 1),
    ],
    { now },
  );
  const get = (id: string) => rows.find((r) => r.id === id)!;
  it("says how long the stock lasts and what to order", () => {
    expect(get("fast")).toMatchObject({
      sold: 120,
      perDay: 4,
      cover: 5,
      order: 100,
      state: "low",
    });
  });
  it("does not take losses for sales", () => {
    expect(get("still")).toMatchObject({
      sold: 0,
      cover: null,
      state: "still",
    });
  });
  it("judges a new product by the days it exists", () => {
    expect(get("new").perDay).toBe(2);
  });
  it("puts what is out first and leaves out what is not sold", () => {
    expect(rows[0].id).toBe("empty");
    expect(get("off")).toBeUndefined();
  });
  it("takes a reorder level of 0 as no reminder", () => {
    expect(isLow(product("a", 0, { reorder_level: 0 }))).toBe(false);
    expect(isLow(product("a", 5))).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { historyWithoutSale } from "@/react-app/lib/pos-delete";

const at = new Date(2026, 2, 1, 12, 0).toISOString();
const sale = {
  id: "s1",
  paymentMethod: "mpesa",
  timestamp: at,
  items: [
    { fuelType: "Super Petrol", litres: 10, quantity: 10, total: 2_000 },
    { quantity: 1, total: 150 },
  ],
};
const entry = {
  tillPayment: 5_000,
  posSales: {
    pmsLitres: 30,
    pmsAmount: 6_000,
    agoLitres: 4,
    agoAmount: 800,
    byTypeLitres: { "Super Petrol": 30, Diesel: 4 },
    byTypeAmount: { "Super Petrol": 6_000, Diesel: 800 },
  },
};

describe("deleting a till sale", () => {
  it("takes its fuel and its M-PESA money out of the shift", () => {
    const next = historyWithoutSale({ "2026-03-01_Day": entry }, sale);
    expect(next["2026-03-01_Day"]).toMatchObject({
      tillPayment: 3_000,
      posSales: {
        pmsLitres: 20,
        pmsAmount: 4_000,
        agoLitres: 4,
        byTypeLitres: { "Super Petrol": 20, Diesel: 4 },
        byTypeAmount: { "Super Petrol": 4_000 },
      },
    });
  });
  it("leaves the till of a cash sale and of a closed shift alone", () => {
    for (const [e, s] of [
      [entry, { ...sale, paymentMethod: "cash" }],
      [{ ...entry, shiftClose: {} }, sale],
    ])
      expect(
        historyWithoutSale({ "2026-03-01_Day": e }, s as typeof sale)[
          "2026-03-01_Day"
        ].tillPayment,
      ).toBe(5_000);
  });
  it("changes nothing for shop goods or an unknown shift", () => {
    const h = { "2026-03-01_Day": entry };
    expect(historyWithoutSale(h, { ...sale, items: [sale.items[1]] })).toBe(h);
    expect(historyWithoutSale({}, sale)).toEqual({});
  });
});

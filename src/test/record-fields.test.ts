import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  creditBalance,
  isSpentExpense,
  parseRecordDate,
  posItemLitres,
  posPaymentMethod,
  posSaleDate,
  recordDay,
} from "@/react-app/lib/record-fields";
import { buildStatement } from "@/react-app/lib/credit-statement";
import {
  allocateDeliveries,
  scoreSupplier,
} from "@/react-app/lib/supplier-metrics";
import { computeAnomalies } from "@/react-app/lib/theft-anomaly";
import {
  getDetectedCountryCode,
  getDetectedCurrency,
} from "@/react-app/lib/currency";
import { resolveMarketCountry } from "@/react-app/lib/station-market";

describe("record field readers match what the writers save", () => {
  it("reads what a credit customer owes from balanceUsed", () => {
    expect(creditBalance({ balanceUsed: 4500 })).toBe(4500);
    expect(creditBalance({ balance: 12 })).toBe(12);
    // A settled account is 0, not a stale legacy balance.
    expect(creditBalance({ balanceUsed: 0, balance: 900 })).toBe(0);
    expect(creditBalance(undefined)).toBe(0);
  });

  it("reads POS sales as Point of Sale writes them", () => {
    const sale = {
      timestamp: "2026-12-30T08:00:00.000Z",
      paymentMethod: "mpesa",
    };
    expect(posSaleDate(sale)).toBe(sale.timestamp);
    expect(posPaymentMethod(sale)).toBe("mpesa");
    expect(posPaymentMethod({})).toBe("cash");
    expect(posItemLitres({ litres: 20, quantity: 1 })).toBe(20);
    expect(posItemLitres({ quantity: 3 })).toBe(0);
  });

  it("does not count rejected expenses as spending", () => {
    expect(isSpentExpense({ status: "rejected" })).toBe(false);
    expect(isSpentExpense({ status: "pending" })).toBe(true);
    expect(isSpentExpense({})).toBe(true);
  });

  it("reads a bare date as a local calendar day", () => {
    expect(parseRecordDate("2026-12-30").getHours()).toBe(0);
    expect(recordDay("2026-12-30")).toBe("2026-12-30");
    expect(recordDay("nonsense")).toBe("");
  });
});

describe("buildStatement", () => {
  const at = (d: string) => new Date(`${d}T14:00:00`).toISOString();
  const tx = [
    {
      id: "1",
      accountId: "a",
      type: "purchase",
      amount: 1000,
      date: at("2026-11-20"),
    },
    {
      id: "2",
      accountId: "a",
      type: "payment",
      amount: 400,
      date: at("2026-12-01"),
    },
    {
      id: "3",
      accountId: "a",
      type: "purchase",
      amount: 250,
      date: at("2026-12-31"),
    },
    {
      id: "4",
      accountId: "b",
      type: "purchase",
      amount: 9999,
      date: at("2026-12-05"),
    },
  ];

  it("carries the opening balance into the period", () => {
    const s = buildStatement(tx, "a", "2026-12-01", "2026-12-31");
    expect(s.opening).toBe(1000);
    expect(s.closing).toBe(850);
    expect(s.rows.map((r) => r.balance)).toEqual([600, 850]);
  });

  it("includes transactions made on the last day", () => {
    const s = buildStatement(tx, "a", "", "2026-12-31");
    expect(s.rows).toHaveLength(3);
    expect(buildStatement(tx, "a", "", "2026-12-30").closing).toBe(600);
  });
});

describe("supplier metrics", () => {
  const po = (id: string, orderDate: string, extra = {}) => ({
    id,
    supplierId: "s",
    supplierName: "Vivo",
    fuelType: "Diesel",
    liters: 10000,
    status: "delivered",
    orderDate,
    expectedDate: "2026-12-10",
    actualDate: "2026-12-10",
    ...extra,
  });
  const load = (quantity: number, date: string) => ({
    supplier: "Vivo",
    fuelType: "Diesel",
    quantity,
    date,
  });

  it("spends each delivery once, across a supplier's orders", () => {
    const orders = [po("1", "2026-12-01"), po("2", "2026-12-05")];
    expect(allocateDeliveries(orders, [load(10000, "2026-12-06")])).toEqual([
      10000, 0,
    ]);
    expect(allocateDeliveries(orders, [load(23000, "2026-12-06")])).toEqual([
      10000, 13000,
    ]);
  });

  it("does not apply a delivery to an order placed after it", () => {
    expect(
      allocateDeliveries([po("1", "2026-12-05")], [load(500, "2026-12-01")]),
    ).toEqual([0]);
  });

  it("scores late and short deliveries, and never invents a score", () => {
    const s = scoreSupplier(
      { id: "s", name: "Vivo" },
      [po("1", "2026-12-01", { actualDate: "2026-12-12" })],
      [load(9000, "2026-12-12")],
    );
    expect(s).toMatchObject({ onTime: 0, fillRate: 90, score: 45 });
    expect(scoreSupplier({ id: "x", name: "New" }, [], []).score).toBeNull();
  });
});

describe("computeAnomalies", () => {
  const reading = (id: string, expectedLevel: number, measuredLevel: number) =>
    ({
      id,
      fuelType: "petrol",
      label: "Petrol",
      date: `2026-12-0${id}`,
      expectedLevel,
      measuredLevel,
      variance: measuredLevel - expectedLevel,
      variancePct: 0,
      status: "ok",
    }) as never;

  it("ignores ordinary sales and flags fuel missing from the tank", () => {
    expect(
      computeAnomalies(
        [reading("1", 20000, 19990), reading("2", 12000, 11995)],
        3,
      ),
    ).toEqual([]);
    const hits = computeAnomalies([reading("3", 10000, 9000)], 3);
    expect(hits).toHaveLength(1);
    expect(hits[0].dropPct).toBeCloseTo(10);
  });
});

describe("station currency comes from the station, for a signed-in user", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      "fuelpro_auth_identity",
      JSON.stringify({ id: "u1", name: "Owner" }),
    );
    localStorage.setItem("fuelpro_current_station_v3", "st1");
    localStorage.setItem(
      "fuelpro_stations_v3_u1",
      JSON.stringify([{ id: "st1", country: "UG", currency: "UGX" }]),
    );
  });
  afterEach(() => localStorage.clear());

  it("resolves the scoped station record", () => {
    expect(getDetectedCurrency()).toBe("UGX");
    expect(getDetectedCountryCode()).toBe("UG");
    expect(resolveMarketCountry("st1")).toBe("UG");
  });
});

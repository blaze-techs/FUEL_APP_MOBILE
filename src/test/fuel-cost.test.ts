import { describe, expect, it } from "vitest";
import {
  buildUnitCost,
  costOfFuelSold,
  isOperatingExpense,
} from "@/react-app/lib/fuel-cost";
import { carryPumpsForward } from "@/react-app/lib/meter-delta";

const load = (date: string, quantity: number, rate: number) => ({
  fuelType: "Diesel",
  date,
  quantity,
  rate,
  totalAmount: quantity * rate,
});
const shift = (date: string, litres: number, fuel = "diesel") => ({
  date,
  fuelPumpsByType: { [fuel]: [{ id: "1", salesL: litres, salesKsh: 1 }] },
});

describe("cost of fuel sold", () => {
  const loads = [load("2026-12-10", 10000, 160), load("2026-12-01", 5000, 150)];

  it("uses the delivery price in force on the day of sale", () => {
    const unit = buildUnitCost(loads, []);
    expect(unit("diesel", "2026-12-05")).toBe(150);
    expect(unit("diesel", "2026-12-10")).toBe(160);
    expect(
      costOfFuelSold(
        [shift("2026-12-05", 100), shift("2026-12-20", 100)],
        unit,
      ),
    ).toEqual({ cost: 31000, uncostedLitres: 0 });
  });

  it("falls back to the cost price, then to the first delivery", () => {
    expect(
      buildUnitCost(loads, [{ name: "Diesel", costPrice: 140 }])(
        "diesel",
        "2026-11-01",
      ),
    ).toBe(140);
    expect(buildUnitCost(loads, [])("diesel", "2026-11-01")).toBe(150);
  });

  it("reports litres it cannot cost instead of treating them as free", () => {
    expect(
      costOfFuelSold(
        [shift("2026-12-05", 40, "kerosene")],
        buildUnitCost(loads, [{ name: "Kerosene", costPrice: 0 }]),
      ),
    ).toEqual({ cost: 0, uncostedLitres: 40 });
  });

  it("does not deduct a tanker payment twice", () => {
    const tanker = { category: "fuel_purchase" };
    expect(isOperatingExpense(tanker, { cost: 10, uncostedLitres: 0 })).toBe(
      false,
    );
    expect(isOperatingExpense(tanker, { cost: 0, uncostedLitres: 5 })).toBe(
      true,
    );
    expect(
      isOperatingExpense({ category: "rent" }, { cost: 10, uncostedLitres: 0 }),
    ).toBe(true);
  });
});

describe("carryPumpsForward", () => {
  it("opens the next shift at the last closing with nothing sold", () => {
    expect(
      carryPumpsForward([
        {
          id: "1",
          openingL: 100,
          closingL: 150,
          openingKsh: 10,
          closingKsh: 90,
          salesL: 50,
          salesKsh: 80,
        },
      ]),
    ).toEqual([
      {
        id: "1",
        openingL: 150,
        closingL: 150,
        openingKsh: 90,
        closingKsh: 90,
        salesL: 0,
        salesKsh: 0,
      },
    ]);
  });
});

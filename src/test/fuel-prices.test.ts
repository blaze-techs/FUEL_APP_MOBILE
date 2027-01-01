import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EPRA_CYCLE,
  EPRA_TOWNS,
  cycleIsCurrent,
  epraTownFromText,
  findEpraTown,
  resolveEpraTown,
} from "@/react-app/config/epra-prices";
import {
  DEFAULT_PRICES,
  KENYA_BASE_PRICES,
  KENYA_CITIES,
  getBasePrice,
  getClosestKenyaCityPrice,
  getCountryPrice,
  isSameFuelType,
  normalizeFuelType,
} from "@/react-app/config/pricing";
import {
  regulatorPrices,
  regulatorRows,
  stationTown,
  withRegulatorPrices,
} from "@/react-app/lib/regulator-price";
import {
  currentEpraTable,
  parseEpraCopy,
  parseEpraPage,
  townPrice,
} from "@/server/vercel-api/_lib/epra-live";

const IN_CYCLE = new Date("2027-01-05T09:00:00Z");
const NEXT_CYCLE = new Date("2027-01-15T09:00:00Z");

// Printed by The Star on 14 December 2026, independently of EPRA's page.
const STAR: Record<string, [number, number, number]> = {
  Nairobi: [223.96, 224.76, 195.24],
  Mombasa: [220.81, 221.61, 192.09],
  Nakuru: [222.73, 223.93, 194.51],
  Kisumu: [223.51, 224.71, 195.28],
  Eldoret: [223.51, 224.71, 195.29],
  Thika: [223.63, 224.43, 194.91],
  Nyeri: [225.84, 226.63, 197.11],
  Meru: [228.61, 229.4, 199.88],
  Embu: [225.4, 226.2, 196.68],
  Machakos: [224.01, 224.8, 195.28],
  Garissa: [230.33, 231.13, 201.61],
  Mandera: [244.62, 245.41, 215.89],
  Lodwar: [229.9, 231.1, 201.67],
  Malindi: [221.95, 222.74, 193.23],
};
const fuel = (over: object) =>
  ({
    id: "a",
    code: "PMS",
    name: "Super Petrol",
    localName: "",
    price: 200,
    active: true,
    ...over,
  }) as any;

afterEach(() => vi.unstubAllGlobals());

describe("EPRA's prices by town", () => {
  it("matches the prices the press printed", () => {
    for (const [town, [p, d, k]] of Object.entries(STAR)) {
      const row = findEpraTown(town, EPRA_TOWNS)!;
      expect([row.petrol, row.diesel, row.kerosene], town).toEqual([p, d, k]);
    }
  });

  it("holds every town once, with prices that fit EPRA's formula", () => {
    expect(EPRA_TOWNS).toHaveLength(229);
    expect(new Set(EPRA_TOWNS.map((t) => t.town)).size).toBe(229);
    for (const t of EPRA_TOWNS) {
      expect(t.diesel - t.petrol, t.town).toBeGreaterThan(0.7);
      expect(t.diesel - t.petrol, t.town).toBeLessThan(1.25);
      expect(t.petrol - t.kerosene, t.town).toBeGreaterThan(28);
      expect(t.petrol - t.kerosene, t.town).toBeLessThan(29);
    }
  });

  it("finds the pricing town from a name, a map position or a county", () => {
    const town = (p: Parameters<typeof resolveEpraTown>[0]) =>
      resolveEpraTown(p);
    expect(town({ names: ["Lodwar Town"] })?.town).toBe("Lodwar");
    // A village near Kakuma is priced by Kakuma, not by the county's Lodwar.
    expect(
      town({
        names: ["Hill Village"],
        counties: ["Turkana"],
        lat: 3.7,
        lng: 34.9,
      }),
    ).toMatchObject({ town: "Kakuma", via: "nearest" });
    expect(town({ names: ["Hill Village"], counties: ["Turkana"] })).toEqual({
      town: "Lodwar",
      via: "county",
    });
    expect(town({ counties: ["Wajir County"] })?.town).toBe("Wajir");
    expect(town({ names: ["Nowhere"] })).toBeNull();
    expect(town({ lat: 0, lng: 0 })).toBeNull();
  });

  it("does not mix up two places with one name", () => {
    // EPRA's Samburu is near Mombasa; Samburu county is in the north.
    expect(
      resolveEpraTown({
        names: ["Samburu"],
        counties: ["Samburu"],
        lat: 1.1,
        lng: 36.7,
      })?.town,
    ).toBe("Maralal");
  });

  it("reads the town from a typed address", () => {
    expect(epraTownFromText("Lodwar, Turkana, Kenya")?.town).toBe("Lodwar");
    expect(epraTownFromText("Main Street, Turkana County")?.town).toBe(
      "Lodwar",
    );
    expect(epraTownFromText("homa bay")?.town).toBe("Homa Bay");
    expect(epraTownFromText("Taita-Taveta")?.town).toBe("Voi");
    expect(epraTownFromText("Samburu, Kenya")?.town).toBe("Maralal");
    expect(epraTownFromText("")).toBeNull();
    expect(epraTownFromText("Auto-detected")).toBeNull();
  });

  it("knows when the cycle ends, in Kenyan time", () => {
    expect(cycleIsCurrent(EPRA_CYCLE, new Date("2027-01-14T20:59:00Z"))).toBe(
      true,
    );
    expect(cycleIsCurrent(EPRA_CYCLE, new Date("2027-01-14T21:01:00Z"))).toBe(
      false,
    );
  });
});

describe("the server's EPRA table", () => {
  const tr = (...c: string[]) =>
    `<tr>${c.map((x) => `<td>${x}</td>`).join("")}</tr>`;
  const page = [
    tr("From", "To", "Town", "Super (PMS)", "Diesel (AGO)", "Kerosene (IK)"),
    tr("15-01-2027", "14-02-2027", "Lodwar", "231.10", "232.20", "203.30"),
    tr("15-12-2026", "14-01-2027", "Lodwar", "229.90", "231.10", "201.67"),
  ].join("");

  it("takes only the rows whose dates include today", () => {
    expect(townPrice(parseEpraPage(page, NEXT_CYCLE)!, "Lodwar")?.petrol).toBe(
      231.1,
    );
    expect(townPrice(parseEpraPage(page, IN_CYCLE)!, "Lodwar")?.petrol).toBe(
      229.9,
    );
    expect(parseEpraPage(page, new Date("2027-03-01"))).toBeNull();
  });

  it("refuses a copy of an old notice", () => {
    const copy = {
      cycleStart: "2026-12-15",
      cycleEnd: "2027-01-14",
      towns: [{ town: "Embu", petrol: 225.4, diesel: 226.2, kerosene: 196.68 }],
    };
    expect(parseEpraCopy(copy, IN_CYCLE)?.towns).toHaveLength(1);
    expect(parseEpraCopy(copy, NEXT_CYCLE)).toBeNull();
    expect(parseEpraCopy("<html>", IN_CYCLE)).toBeNull();
  });

  it("answers from the stored table, then EPRA, and never with old prices", async () => {
    const calls: string[] = [];
    let body: () => Response = () => new Response("", { status: 403 });
    vi.stubGlobal("fetch", async (u: string) => {
      calls.push(new URL(u).host);
      return body();
    });
    expect((await currentEpraTable(IN_CYCLE))?.towns).toHaveLength(229);
    expect(calls).toEqual([]);
    expect(await currentEpraTable(NEXT_CYCLE)).toBeNull();
    expect(calls).toEqual(["www.epra.go.ke", "kenyacalculators.co.ke"]);
    body = () => new Response(page);
    const later = new Date(NEXT_CYCLE.getTime() + 11 * 60_000);
    expect((await currentEpraTable(later))?.from).toBe("2027-01-15");
  });
});

describe("the prices every screen uses", () => {
  it("all come from the one table", () => {
    expect(KENYA_BASE_PRICES.petrol).toBe(STAR.Nairobi[0]);
    expect(DEFAULT_PRICES.petrol).toBe(KENYA_BASE_PRICES.petrol);
    expect(getBasePrice("diesel")).toBe(KENYA_BASE_PRICES.diesel);
    expect(getBasePrice("kerosene")).toBe(KENYA_BASE_PRICES.kerosene);
    for (const c of KENYA_CITIES)
      expect(findEpraTown(c.name, EPRA_TOWNS)?.petrol).toBe(c.petrolPrice);
    const lodwar = getClosestKenyaCityPrice(3.1219, 35.5972);
    expect(lodwar).toMatchObject({ name: "Lodwar", dieselPrice: 231.1 });
  });

  it("non-Kenya countries never resolve to Kenyan KSh prices", () => {
    const us = getCountryPrice("US", "petrol");
    expect(us.currency).not.toBe("KES");
    expect(us.price).toBeGreaterThan(0.5);
    expect(us.price).toBeLessThan(3);
  });

  it("does not take another product for diesel or petrol", () => {
    for (const name of [
      "Biodiesel B20",
      "Bio Diesel",
      "Ethanol Blend E10",
      "Aviation Gasoline",
      "Jet A-1 Fuel",
      "Industrial Fuel Oil",
    ])
      expect(normalizeFuelType(name), name).toBeNull();
    expect(isSameFuelType("Biodiesel B20", "Diesel")).toBe(false);
    expect(normalizeFuelType("Super Diesel")).toBe("diesel");
    expect(normalizeFuelType("Diesel B7")).toBe("diesel");
  });
});

describe("Auto (regulator)", () => {
  const list = [
    fuel({ id: "p", source: "auto" }),
    fuel({ id: "d", name: "AGO", price: 210, source: "user" }),
    fuel({ id: "v", name: "V-Power", price: 240, source: "auto" }),
    fuel({ id: "k", name: "Kerosene", active: false, source: "auto" }),
  ];

  it("uses the chosen town, then the address, then the device", () => {
    const at = { lat: 3.71, lng: 34.86 };
    expect(
      stationTown({ chosen: "Kalokol", address: ["Lodwar"], ...at }),
    ).toMatchObject({ town: "Kalokol", from: "chosen" });
    expect(stationTown({ address: ["", "Lodwar"], ...at })).toMatchObject({
      town: "Lodwar",
      from: "address",
    });
    expect(stationTown({ address: ["Auto-detected"], ...at })).toMatchObject({
      town: "Kakuma",
      from: "device",
    });
    expect(stationTown({})).toBeNull();
  });

  it("changes only the fuels that are on automatic", async () => {
    const epra = (await regulatorPrices("Lodwar", IN_CYCLE))!;
    expect(epra.prices).toEqual({
      petrol: 229.9,
      diesel: 231.1,
      kerosene: 201.67,
    });
    expect(regulatorRows(list, epra.prices).map((r) => r.id)).toEqual([
      "p",
      "d",
    ]);
    const auto = withRegulatorPrices(list, epra.prices);
    expect(auto.map((f) => f.price)).toEqual([229.9, 210, 240, 200]);
    expect(withRegulatorPrices(auto, epra.prices)).toBe(auto);
    const both = withRegulatorPrices(list, epra.prices, ["p", "d"]);
    expect(both[1]).toMatchObject({ price: 231.1, source: "auto" });
  });

  it("gives no price when the new cycle is not known yet", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            prices: { super_petrol: 229.9, diesel: 231.1, kerosene: 201.67 },
            valid_from: "2026-12-15",
            valid_to: "2027-01-14",
          }),
        ),
    );
    expect(await regulatorPrices("Lodwar", NEXT_CYCLE)).toBeNull();
  });
});

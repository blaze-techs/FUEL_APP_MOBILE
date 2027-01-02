import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dayIn,
  debtRows,
  ownShifts,
  salesFigures,
  tankRows,
} from "@/react-app/lib/branch-figures";
import {
  checkChange,
  kindsFor,
  statusOf,
  waitMinutes,
} from "@/react-app/lib/change-kinds";
import { filled, partnerView } from "@/react-app/lib/partner-sections";
import { figuresFrom } from "@/react-app/lib/station-figures";
import { resolveGrantForAccess } from "@/server/vercel-api/_lib/station-snapshot-for-grant";
import { saveAsk } from "@/server/vercel-api/_lib/change-asks";
import { livePartnerPage } from "@/server/vercel-api/_lib/partner-page";

const pumps = (amount: number) => ({
  fuelPumpsByType: {
    petrol: [{ id: "1", name: "P1", salesL: amount / 200, salesKsh: amount }],
  },
});
const history = {
  "2027-01-10_Day": pumps(1000),
  "2027-01-06_Night": {
    ...pumps(500),
    fuelTankValuesByType: { petrol: { closing: 4000 } },
  },
  "2027-01-01_Day": pumps(300),
};
afterEach(() => vi.unstubAllGlobals());

describe("pages outside the main app show its figures", () => {
  it("add up the same as the main app", () => {
    const main = figuresFrom(
      { compact: { salesHistory: history } },
      {},
      new Date("2027-01-10T12:00:00"),
    );
    const page = salesFigures(history, "2027-01-10");
    expect(page).toMatchObject({
      today: main.today,
      week: main.week,
      weekBefore: main.weekBefore,
      month: main.month,
    });
    expect(page.days.map((d) => d.amount)).toEqual(
      main.days.map((d) => d.amount),
    );
  });
  it("know today where the station is", () => {
    expect(dayIn("Africa/Nairobi", new Date("2027-01-01T22:30:00Z"))).toBe(
      "2027-01-02",
    );
  });
  it("take the newest measure of a tank", () => {
    expect(tankRows(history, [])[0]).toMatchObject({ litres: 4000 });
    const t = tankRows(history, [
      {
        fuelType: "Super Petrol",
        measuredLevel: 3500,
        date: "2027-01-09T08:00:00Z",
        waterMm: 4,
      },
    ]);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ litres: 3500, water: 4 });
  });
  it("list debts of accounts and of fuel statements", () => {
    const d = debtRows([{ customerName: "Ann", balanceUsed: 70 }], {
      clients: {
        Bo: {
          deliveredTo: "Bo",
          rows: [{ amount: 50, litres: 1, reg: "KAA" }],
        },
      },
    });
    expect(d.map((x) => [x.name, x.balance])).toEqual([
      ["Ann", 70],
      ["Bo", 50],
    ]);
  });
  it("find a worker's own shifts however the name is typed", () => {
    expect(
      ownShifts(
        [
          { employeeName: "ANN  Lee", date: "2027-01-10" },
          { employeeName: "Bo", date: "2027-01-10" },
        ],
        "Ann Lee",
      ),
    ).toHaveLength(1);
  });
});

describe("asking for a change", () => {
  it("keeps only known fields with right values", () => {
    expect(
      checkChange("price", { fuel: "Diesel", price: "1,000.5", evil: "x" }),
    ).toEqual({ kind: "price", data: { fuel: "Diesel", price: 1000.5 } });
    expect(
      checkChange("price", { fuel: "Diesel", price: "-1" }),
    ).toHaveProperty("error");
    expect(checkChange("expense", { category: "Other" })).toHaveProperty(
      "error",
    );
    expect(
      checkChange("leave", { from: "2027-01-05", to: "2027-01-01" }),
    ).toHaveProperty("error");
    expect(checkChange("toString", {})).toHaveProperty("error");
  });
  it("offers what belongs to the sections somebody has", () => {
    expect(kindsFor(["credit"])).toEqual(["payment", "fuel", "note"]);
    expect(kindsFor(["partner"])).toEqual(["contact", "note"]);
  });
  it("has no effect after its time", () => {
    const r = { status: "waiting" as const, until: "2027-01-01T10:00:00Z" };
    expect(statusOf(r, Date.parse("2027-01-01T09:59:59Z"))).toBe("waiting");
    expect(statusOf(r, Date.parse("2027-01-01T10:00:00Z"))).toBe("expired");
    expect(waitMinutes({ minutes: 10 })).toBe(10);
    expect(waitMinutes({ minutes: 3 })).toBe(30);
  });
  it("is saved beside the books, with the time the station chose", async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string, o?: any) => {
        if (o?.method === "POST") {
          posts.push(JSON.parse(o.body));
          return { ok: true };
        }
        return {
          ok: true,
          json: async () =>
            String(u).includes("change_settings")
              ? [{ id: "x", data: { minutes: 10 } }]
              : [],
        };
      }),
    );
    const who = {
      ownerId: "o",
      stationId: "s",
      by: "code1",
      name: "Ann",
      from: "access" as const,
      tabs: ["expenses"],
    };
    expect(
      await saveAsk(
        who,
        "price",
        { fuel: "Diesel", price: 5 },
        "http://x",
        "k",
      ),
    ).toHaveProperty("error");
    expect(posts).toEqual([]);
    const r = await saveAsk(who, "note", { text: "The gate" }, "http://x", "k");
    expect(
      "request" in r && Date.parse(r.request.until) - Date.parse(r.request.at),
    ).toBe(600_000);
    expect(posts[0]).toMatchObject({
      owner_id: "o",
      station_id: "s",
      data: { status: "waiting", by: "code1" },
    });
    expect(posts[0].id).toMatch(/^change_request_[0-9a-f]{18}__o__s$/);
  });
});

describe("partner pages", () => {
  const books = {
    compact: {
      invoices: {
        "INV-1": {
          customer: { name: "acme haulers ltd" },
          totalAmount: 40,
          date: "2027-01-02",
        },
        "INV-2": { customer: { name: "Other" }, totalAmount: 9 },
      },
      clients: {
        "Acme Haulers": {
          deliveredTo: "Acme Haulers",
          rows: [
            {
              date: "2027-01-01",
              reg: "KAA 1A",
              fuel: "Diesel",
              litres: 10,
              amount: 30,
            },
          ],
        },
      },
    },
    credit_accounts: [
      {
        id: "a",
        customerName: "Acme Haulers",
        balanceUsed: 100,
        creditLimit: 500,
        phone: "1",
      },
    ],
    credit_transactions: [
      {
        id: "t",
        accountId: "a",
        type: "purchase",
        amount: 100,
        date: "2027-01-01",
      },
      { id: "u", accountId: "b", type: "purchase", amount: 7 },
    ],
  };
  it("show one partner's records as they are now, and nobody else's", () => {
    const v = partnerView("customer", "a", books);
    expect(v).toMatchObject({ name: "Acme Haulers", balance: 130 });
    const of = (k: string) => filled(v.sections).find((s) => s.key === k)!.data;
    expect(of("statement")).toHaveLength(1);
    expect(of("invoices")).toEqual([["INV-1", "2027-01-02", 40, "unpaid"]]);
    expect(of("fuel")).toHaveLength(1);
  });
  it("are empty once the record is deleted", () => {
    expect(partnerView("customer", "gone", books).name).toBe("");
    expect(partnerView("nonsense", "a", books).name).toBe("");
  });
  it("are worked out by the server from the books, not from the link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: unknown) => ({
        ok: true,
        json: async () =>
          String(u).includes("/stations")
            ? [{ name: "Hill Station", phone: "0700" }]
            : [
                { id: "user_o_s_compact__o__s", data: books.compact },
                { id: "credit_accounts__o__s", data: books.credit_accounts },
                { id: "payment_details__o__s", data: { till: "555" } },
              ],
      })),
    );
    const doc = {
      token: "t",
      kind: "customer",
      entityId: "a",
      entityName: "Old name",
      sections: [{ key: "x", title: "Old" }],
    };
    const page = (await livePartnerPage(doc, "o", "s", "http://x", "k"))!;
    expect(page).toMatchObject({
      entityName: "Acme Haulers",
      balance: 130,
      stationName: "Hill Station",
      paymentMethods: [{ kind: "till", number: "555" }],
    });
    expect(JSON.stringify(page)).not.toContain("Old");
    expect(
      await livePartnerPage(
        { ...doc, entityId: "gone" },
        "o",
        "s",
        "http://x",
        "k",
      ),
    ).toBeNull();
  });
});

it("still shows the station to the one person a single-use link let in", async () => {
  const row = {
    id: "g1",
    code: "ABC",
    station_id: "s",
    owner_id: "o",
    enabled: true,
    revoked: false,
    max_uses: 1,
    uses: 1,
    allowed_tabs: ["sales", "credit"],
    scope_tabs: ["credit"],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => [row] })),
  );
  expect((await resolveGrantForAccess("ABC", "http://x", "k")).reason).toBe(
    "used_up",
  );
  const r = await resolveGrantForAccess("ABC", "http://x", "k", "g1");
  expect(r.grant?.allowedTabs).toEqual(["credit"]);
});

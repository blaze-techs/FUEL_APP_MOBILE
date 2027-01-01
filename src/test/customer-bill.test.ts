import { describe, expect, it } from "vitest";
import {
  buildCustomerRecords,
  namesOf,
} from "@/react-app/lib/customer-records";
import { buildCustomerPortalDoc } from "@/react-app/lib/customer-portal-service";
import {
  billsFor,
  billSources,
  periodOf,
  periodStatement,
  vehiclesIn,
} from "@/react-app/lib/customer-bill";
import {
  accountNamed,
  likelyAccounts,
  nameLikeness,
} from "@/react-app/lib/customer-names";

const row = (date: string, reg: string, litres: number, amount: number) => ({
  date,
  reg,
  fuel: litres ? "Diesel" : "",
  litres,
  price: litres ? amount / litres : 0,
  amount,
});
const sheet = {
  deliveredTo: "Acme Haulers Ltd",
  rows: [
    row("2026-11-28", "KAA 111A", 100, 20000),
    row("2026-12-02", "KAA 111A", 50, 10000),
    row("2026-12-05", "kaa111a", 10, 2000),
    row("2026-12-06", "KBB 222B", 20, 4000),
    row("2026-12-10", "PAYMENT", 0, -15000),
    row("2027-01-02", "KBB 222B", 5, 1000),
  ],
} as any;
const account = {
  id: "c1",
  customerName: "Acme Haulers",
  otherNames: ["Acme Haulers Ltd"],
};
const records = (over = {}) =>
  buildCustomerRecords({
    accountId: "c1",
    accountName: account.customerName,
    otherNames: account.otherNames,
    allAccountNames: ["Acme Haulers", "Acme Haulers Ltd", "Other"],
    clients: { "Acme Haulers Ltd": sheet },
    ...over,
  });

describe("a customer written in two ways", () => {
  it("gets the statement of the linked spelling, and nobody else's", () => {
    expect(records()[0].id).toBe("fuel-statement");
    expect(records({ otherNames: [] })).toEqual([]);
    // Another account has the same spelling: nobody can say whose it is.
    expect(
      records({
        allAccountNames: [
          "Acme Haulers",
          "Acme Haulers Ltd",
          "acme haulers ltd",
        ],
      }),
    ).toEqual([]);
  });
  it("is suggested by likeness, but not linked by itself", () => {
    expect(
      nameLikeness("Lokiru Transport", "Lokiru Transporters Ltd"),
    ).toBeGreaterThan(0.6);
    expect(nameLikeness("Lokiru", "Lokiru Transport")).toBeGreaterThan(0.6);
    expect(nameLikeness("Green Farm", "Blue Lake Hotel")).toBeLessThan(0.5);
    expect(nameLikeness("Ltd", "Co Ltd")).toBe(0);
    expect(accountNamed([account], " ACME haulers  ltd")?.id).toBe("c1");
    expect(likelyAccounts([account], "Acme Hauler")[0].account.id).toBe("c1");
    expect(namesOf({ customerName: "A", otherNames: ["a", "", "B"] })).toEqual([
      "A",
      "B",
    ]);
  });
  it("shows what is owed on the statement instead of an empty page", () => {
    const doc = buildCustomerPortalDoc({
      token: "abcdefghij12",
      account: { ...account, balance: 500 },
      transactions: [],
      records: records(),
      currencySymbol: "KES",
      expiresAt: "2028-01-01",
      now: Date.parse("2027-01-10T10:00:00"),
    });
    expect(doc.balance).toBe(22500);
    expect(doc.onStatement).toBe(22000);
    expect(doc.transactions[0]).toMatchObject({
      type: "purchase",
      amount: 1000,
    });
    expect(doc.transactions).toHaveLength(6);
    expect(doc.overdue).toBeGreaterThan(0);
  });
});

describe("statement and invoice for a period", () => {
  const [s] = billSources(records());
  const [from, to] = ["2026-12-01", "2026-12-31"];
  it("brings forward what was owed before, and ends on the right balance", () => {
    expect(periodOf(s, from, to)).toMatchObject({
      opening: 20000,
      supplied: 16000,
      paid: 15000,
      closing: 21000,
    });
    expect(periodOf(s, "", "").closing).toBe(22000);
    const r = periodStatement(s, from, to);
    expect(r.rows[0][1]).toBe("Brought forward");
    expect(r.rows.at(-1)!.at(-1)).toBe(21000);
  });
  it("counts one vehicle once, however its number is typed", () => {
    expect(vehiclesIn(s, from, to)).toMatchObject([
      { label: "KAA 111A", fills: 2, litres: 60, amount: 12000 },
      { label: "KBB 222B", fills: 1, litres: 20, amount: 4000 },
    ]);
  });
  it("bills all vehicles together or each alone, without payments", () => {
    const base = { from, to, vehicles: [], customer: "Acme" };
    const one = billsFor(s, { ...base, each: false });
    expect(one.map((b) => b.total)).toEqual([16000]);
    const two = billsFor(s, { ...base, each: true });
    expect(two.map((b) => b.total)).toEqual([12000, 4000]);
    expect(new Set([...one, ...two].map((b) => b.number)).size).toBe(3);
    expect(
      billsFor(s, { ...base, vehicles: ["KBB222B"], each: false })[0],
    ).toMatchObject({ vehicle: "KBB 222B", total: 4000 });
    // The same choice has the same number, so a copy is not a second invoice.
    expect(billsFor(s, { ...base, each: false })[0].number).toBe(one[0].number);
  });
});

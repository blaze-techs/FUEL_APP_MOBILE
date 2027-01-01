import { describe, expect, it } from "vitest";
import {
  buildCustomerRecords,
  RECORD_ROW_LIMIT,
  type CustomerRecordSources,
} from "@/react-app/lib/customer-records";
import {
  recordToCsv,
  recordToHtml,
  recordToPdf,
} from "@/react-app/lib/customer-record-files";
import { buildCustomerPortalDoc } from "@/react-app/lib/customer-portal-service";

const sheet = (reg: string) => ({
  rows: [
    {
      date: "2026-12-01",
      reg,
      fuel: "Diesel",
      litres: 100,
      amount: 17000,
      name: "Internal driver note",
      debt: 0,
      margin: 999,
    },
    {
      date: "2026-12-05",
      reg: "PAYMENT",
      fuel: "-",
      litres: 0,
      amount: -5000,
      name: "",
      debt: 0,
    },
  ],
});
const sources = (
  over: Partial<CustomerRecordSources> = {},
): CustomerRecordSources => ({
  accountId: "a1",
  accountName: "Acme Logistics",
  allAccountNames: ["Acme Logistics", "Beta Movers"],
  creditTransactions: [
    {
      id: "1",
      accountId: "a1",
      type: "purchase",
      amount: 900,
      date: "2026-12-02",
      description: "Acme fill",
    },
    {
      id: "2",
      accountId: "a2",
      type: "purchase",
      amount: 1,
      date: "2026-12-02",
      description: "BETA SECRET",
    },
  ],
  clients: {
    "acme  logistics": sheet("KAA 001A") as never,
    "Beta Movers": sheet("BETA SECRET") as never,
  },
  invoices: {
    "INV-1": {
      customer: { name: "ACME LOGISTICS" },
      date: "2026-12-03",
      totalAmount: 500,
      status: "unpaid",
    },
    "INV-2": {
      customer: { name: "Acme Logistics" },
      date: "2026-12-04",
      totalAmount: 70,
      status: "void",
    },
    "BETA SECRET": {
      customer: { name: "Beta Movers" },
      date: "2026-12-03",
      totalAmount: 5,
      status: "unpaid",
    },
    "BETA SECRET 2": {
      customer: { name: "" },
      date: "2026-12-03",
      totalAmount: 5,
    },
  },
  posTransactions: [
    {
      customerName: "Acme Logistics",
      timestamp: "2026-12-06T09:00:00Z",
      invoiceNumber: "R1",
      paymentMethod: "card",
      total: 3400,
      cashier: "STAFF NAME",
      items: [{ name: "Diesel", litres: 20, quantity: 1 }],
    },
    {
      customerName: "Beta Movers",
      timestamp: "2026-12-06T09:00:00Z",
      invoiceNumber: "BETA SECRET",
      total: 1,
      items: [],
    },
  ],
  quotations: [
    {
      customerName: "Acme Logistics",
      quoteNumber: "Q1",
      status: "sent",
      date: "2026-12-01",
      validUntil: "2026-12-31",
      totalAmount: 10,
    },
    {
      customerName: "Acme Logistics",
      quoteNumber: "DRAFT",
      status: "draft",
      date: "2026-12-01",
      totalAmount: 10,
    },
  ],
  receipts: [
    {
      customerName: "Acme Logistics",
      receiptNumber: "RCT1",
      receiptDate: "2026-12-07",
      taxEnabled: true,
      taxRate: 16,
      items: [{ quantity: 2, rate: 50 }],
    },
  ],
  ...over,
});
const byId = (src: CustomerRecordSources) =>
  Object.fromEntries(buildCustomerRecords(src).map((r) => [r.id, r]));

describe("customer records", () => {
  it("collects every kind of record for the customer", () => {
    const r = byId(sources());
    expect(Object.keys(r)).toEqual([
      "account-statement",
      "fuel-statement",
      "invoices",
      "purchases",
      "receipts",
      "quotations",
    ]);
    expect(r["fuel-statement"].rows.map((x) => x[5])).toEqual([17000, 12000]);
    expect(r["fuel-statement"].summary.at(-1)?.value).toBe(12000);
    expect(r.invoices.rows).toEqual([
      ["2026-12-03", "INV-1", "Unpaid", 500, 500],
    ]);
    expect(r.purchases.rows[0].slice(1)).toEqual([
      "R1",
      "Diesel",
      20,
      "CARD",
      3400,
    ]);
    expect(r.receipts.rows[0][4]).toBeCloseTo(116);
    expect(r.quotations.rows).toHaveLength(1);
  });

  it("never carries another customer's rows or internal fields", () => {
    const out = JSON.stringify(buildCustomerRecords(sources()));
    for (const secret of [
      "BETA SECRET",
      "STAFF NAME",
      "Internal driver note",
      "margin",
      "DRAFT",
    ])
      expect(out).not.toContain(secret);
  });

  it("withholds name-linked records when two accounts share a name", () => {
    const r = byId(
      sources({ allAccountNames: ["Acme Logistics", " acme logistics "] }),
    );
    expect(Object.keys(r)).toEqual(["account-statement"]);
  });

  it("matches nothing for an unnamed account", () => {
    expect(Object.keys(byId(sources({ accountName: "" })))).toEqual([
      "account-statement",
    ]);
  });

  it("uses the open sheet only when it is addressed to this customer", () => {
    const data = {
      columns: [],
      totals: {} as never,
      rows: [
        {
          date: "2026-12-09",
          reg: "KBB",
          fuel: "Diesel",
          litres: 1,
          amount: 1,
          name: "",
          debt: 0,
        },
      ],
    };
    expect(
      byId(sources({ currentSheet: { deliveredTo: "Acme Logistics", data } }))[
        "fuel-statement"
      ].rows,
    ).toHaveLength(1);
    expect(
      byId(sources({ currentSheet: { deliveredTo: "Beta Movers", data } }))[
        "fuel-statement"
      ].rows,
    ).toHaveLength(2);
    expect(
      byId(sources({ currentSheet: { deliveredTo: "", data } }))[
        "fuel-statement"
      ].rows,
    ).toHaveLength(2);
  });

  it("trims long histories but keeps totals complete", () => {
    const creditTransactions = Array.from(
      { length: RECORD_ROW_LIMIT + 10 },
      (_, i) => ({
        id: String(i),
        accountId: "a1",
        type: "purchase",
        amount: 1,
        date: new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString(),
      }),
    );
    const r = byId(sources({ creditTransactions }))["account-statement"];
    expect(r.rows).toHaveLength(RECORD_ROW_LIMIT);
    expect(r.omitted).toBe(10);
    expect(r.summary.at(-1)?.value).toBe(RECORD_ROW_LIMIT + 10);
  });
});

describe("record files", () => {
  const party = {
    stationName: "Lokichar <b>Fuel</b>",
    customerName: "=HYPERLINK(1)",
    currencySymbol: "KSh",
    asAt: "2026-12-30T10:00:00Z",
  };
  const record = buildCustomerRecords(sources())[1];

  it("escapes names in the printed page and defuses spreadsheet formulas", () => {
    expect(recordToHtml(record, party)).not.toContain("<b>Fuel</b>");
    expect(recordToCsv(record, party)).toContain("'=HYPERLINK(1)");
    // A payment is a real negative number, not text.
    expect(recordToCsv(record, party)).toContain(",-5000,12000");
  });

  it("produces a PDF", async () => {
    const pdf = await recordToPdf(record, party);
    expect(pdf.size).toBeGreaterThan(1000);
  });
});

describe("customer page invoices", () => {
  it("does not list a voided invoice as unpaid", () => {
    const doc = buildCustomerPortalDoc({
      token: "abcDEF123456",
      account: { id: "a1", customerName: "Acme Logistics" },
      transactions: [],
      invoices: [
        { number: "1", customer: { name: "Acme Logistics" }, status: "void" },
        { number: "2", customer: { name: "Acme Logistics" }, status: "unpaid" },
      ],
      currencySymbol: "KSh",
      expiresAt: "2027-01-01",
    });
    expect(doc.invoices.map((i) => i.number)).toEqual(["2"]);
  });
});

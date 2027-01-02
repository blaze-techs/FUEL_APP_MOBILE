/** Invented companies, people and figures. */
import { describe, expect, it, vi } from "vitest";
import {
  findSaved,
  fromAi,
  fromTable,
  fromText,
  missingIn,
  toDay,
  toNumber,
  toTime,
  type IntakeItem,
  type SavedData,
} from "@/react-app/lib/document-intake";
import {
  employeeOf,
  offloadOf,
  readingOf,
  withCustomerFuel,
} from "@/react-app/lib/intake-save";
import { canRead, readDocument } from "@/react-app/lib/intake-read";
import {
  INTAKE_PROMPT,
  INTAKE_SCHEMA,
} from "../server/vercel-api/_lib/intake-prompt";
import { strToU8, zipSync } from "fflate";

const reader = vi.hoisted(() => ({ readAnyDocument: vi.fn() }));
vi.mock("@/react-app/lib/gemini-vision-ocr", () => reader);

const today = "2026-06-30";
const empty: SavedData = {
  offloads: [],
  expenses: [],
  products: [],
  payments: [],
  clients: {},
  readings: [],
  suppliers: [],
  permits: [],
  employees: [],
  tests: [],
};
const ai = {
  has_fuel_certificate: false,
  has_shift_notebook: false,
  has_shift_report: false,
  has_mpesa_statement: false,
  fuel_deliveries: [
    {
      date: "2026-06-03",
      time: "9:05",
      fuel: "AGO",
      litres: 10000,
      price_per_litre: null,
      amount: "1,500,000",
      supplier: "Example Oil Ltd",
      truck: "kab 123c",
      driver: "J. Test",
      document_number: "DN-77",
      uncertain: ["litres"],
    },
    { fuel: null, litres: null, uncertain: [] },
  ],
  expenses: [
    {
      date: "2026-06-03",
      description: "Hose repair",
      amount: 2500,
      category: "maintenance",
      payment_method: "mpesa",
      paid_to: "Example Garage",
      reference: "R1",
      uncertain: [],
    },
  ],
  suppliers: [{ name: "Example Oil Ltd", phone: "0700000000", uncertain: [] }],
};

describe("values", () => {
  it("reads numbers, dates and times as they are written", () => {
    expect(toNumber("KSh 1,234.50")).toBe("1234.5");
    expect(toNumber("10 000 L")).toBe("10000");
    expect(toNumber("nil")).toBe("");
    expect(toDay("03/04/2026")).toBe("2026-04-03");
    expect(toDay("3.4.26")).toBe("2026-04-03");
    expect(toDay("3rd April 2026")).toBe("2026-04-03");
    expect(toTime("2:05 PM")).toBe("14:05");
  });
});

describe("what the AI is asked", () => {
  it("has every field the app uses, and no field it cannot use", () => {
    for (const [name, list] of Object.entries(INTAKE_SCHEMA.properties)) {
      expect(INTAKE_PROMPT).toContain(name);
      const row = (list as any).items?.properties;
      if (!row) continue;
      const filled = Object.fromEntries(
        Object.entries(row).map(([k, t]: [string, any]) => [
          k,
          t.type === "number" ? 5 : /date/.test(k) ? "2026-06-01" : "words",
        ]),
      );
      const [item] = fromAi(
        { [name]: [{ ...filled, uncertain: [] }] },
        today,
      ).items;
      expect(item, name).toBeDefined();
      // The page is kept beside the fields.
      const given = Object.keys(row).filter(
        (k) => k !== "uncertain" && k !== "page",
      ).length;
      expect(
        Object.keys(item.fields).length,
        `${name} loses a field`,
      ).toBeGreaterThanOrEqual(given);
    }
  });
});

describe("the AI reader's answer", () => {
  const { items } = fromAi(ai, today);
  const get = (k: string) => items.find((i) => i.kind === k)!;
  it("becomes one entry for each tab", () => {
    expect(items.map((i) => i.kind)).toEqual([
      "delivery",
      "expense",
      "supplier",
    ]);
    expect(get("delivery").fields).toMatchObject({
      quantity: "10000",
      rate: "150",
      total: "1500000",
      truck: "KAB 123C",
      time: "09:05",
    });
    expect(get("delivery").check).toEqual(["quantity"]);
    expect(missingIn(get("delivery"))).toEqual([]);
    expect(get("expense").fields).toMatchObject({
      category: "maintenance",
      method: "M-PESA",
    });
  });
  it("marks figures that contradict each other, and dates after today", () => {
    const bad = fromAi(
      {
        fuel_deliveries: [
          {
            ...ai.fuel_deliveries[0],
            price_per_litre: 105,
            date: "2026-07-15",
          },
        ],
      },
      today,
    ).items[0];
    expect(bad.check).toEqual(
      expect.arrayContaining(["quantity", "rate", "total", "date"]),
    );
  });
  it("survives an answer of any shape", () => {
    for (const x of [
      null,
      [],
      "x",
      { expenses: "no" },
      { expenses: [1, null] },
    ])
      expect(fromAi(x, today).items).toEqual([]);
  });
  it("asks for what the paper does not say", () => {
    const i = fromAi(
      { fuel_deliveries: [{ fuel: "Diesel", litres: 5000 }] },
      today,
    ).items[0];
    expect(missingIn(i)).toEqual([
      "Date",
      "Price per litre",
      "Supplier",
      "Truck registration",
      "Driver",
    ]);
  });
});

describe("tables", () => {
  it("knows deliveries, expenses, stock, payments and customers apart", () => {
    const kinds = [
      [
        ["Date", "Supplier", "Truck", "Driver", "Product", "Litres", "Rate"],
        ["03/06/2026", "Example Oil", "KAB 1A", "Jo", "Petrol", "8,000", "160"],
        ["Total", "", "", "", "", "8,000", ""],
      ],
      [
        ["Date", "Description", "Amount"],
        ["03/06/2026", "Stationery", "450"],
      ],
      [
        ["Item", "SKU", "Qty on hand", "Cost price", "Selling price"],
        ["Oil 1L", "OIL1", "12", "400", "550"],
      ],
      [
        ["Receipt No.", "Completion Time", "Details", "Paid In"],
        ["ABC1234567", "2026-06-03 10:11:12", "Payment from Jo", "900.00"],
      ],
      [
        ["Date", "Reg No", "Fuel Type", "Litres", "Amount", "Name"],
        ["03/06/2026", "KAB 2B", "Diesel", "50", "9,000", "Driver"],
      ],
      [
        ["Date", "Tank", "Closing dip (litres)"],
        ["03/06/2026", "Diesel", "7,400"],
      ],
    ].map((rows) => fromTable(rows, today));
    expect(kinds.map((k) => k.map((i) => i.kind))).toEqual([
      ["delivery"],
      ["expense"],
      ["product"],
      ["payment"],
      ["customerFuel"],
      ["tank"],
    ]);
    expect(kinds[0][0].fields).toMatchObject({
      date: "2026-06-03",
      quantity: "8000",
      total: "1280000",
    });
    expect(kinds[2][0].fields).toMatchObject({
      mode: "count",
      cost: "400",
      price: "550",
    });
    expect(kinds[3][0].fields).toMatchObject({ time: "10:11", amount: "900" });
  });
  it("takes the customer's name from above the table, payments as payments", () => {
    const items = fromTable(
      [
        ["Customer: Example Transport"],
        ["Date", "Reg No", "Fuel", "Litres", "Amount"],
        ["2026-06-01", "KAB 2B", "Diesel", "50", "9000"],
        ["2026-06-02", "PAYMENT", "", "0", "-4000"],
      ],
      today,
    );
    expect(items[0].fields.customer).toBe("Example Transport");
  });
  it("leaves a table it does not know alone", () => {
    expect(
      fromTable(
        [
          ["Team", "Points"],
          ["A", "3"],
        ],
        today,
      ),
    ).toEqual([]);
  });
});

describe("printed text without AI", () => {
  it("reads a delivery note", () => {
    const [i] = fromText(
      `EXAMPLE OIL LTD
DELIVERY NOTE No: DN-88   Date: 04/06/2026
Truck: KAB 123C  trailer ZA 1234
Driver: Jo Test
Supplier: Example Oil Ltd
Automotive Diesel (AGO)  10,000  150.25  1,502,500.00`,
      today,
    );
    expect(i.kind).toBe("delivery");
    expect(i.fields).toMatchObject({
      date: "2026-06-04",
      quantity: "10000",
      rate: "150.25",
      total: "1502500",
      truck: "KAB 123C",
      driver: "Jo Test",
      supplier: "Example Oil Ltd",
      invoiceNo: "DN-88",
    });
  });
  it("reads a receipt as an expense to check", () => {
    const [i] = fromText(
      "EXAMPLE HARDWARE\nCASH SALE RECEIPT No: 551\n05/06/2026\nPipe 2 x 400 800.00\nSub total 800.00\nVAT 128.00\nTOTAL 928.00\nPaid cash",
      today,
    );
    expect(i).toMatchObject({
      kind: "expense",
      fields: { amount: "928", date: "2026-06-05", reference: "551" },
    });
    expect(i.check).toContain("amount");
  });
  it("finds nothing in a letter", () => {
    expect(
      fromText("Dear Sir,\nThank you for your visit in 2025.", today),
    ).toEqual([]);
  });
});

describe("what is saved already", () => {
  const item = fromAi(ai, today).items[0];
  const as = (i: IntakeItem) => offloadOf(i, "note.pdf");
  it("recognises the same delivery, not another one", () => {
    const offloads = [as(item)];
    expect(offloads[0]).toMatchObject({ fuelType: "AGO", quantity: 10000 });
    expect(findSaved(item, { ...empty, offloads })).toBeTruthy();
    const other = { ...item, fields: { ...item.fields, quantity: "8000" } };
    expect(findSaved(other, { ...empty, offloads })).toBeNull();
  });
  it("puts customer fuel in order of date with a right balance", () => {
    const entry = (fields: Record<string, string>): IntakeItem => ({
      id: "x",
      kind: "customerFuel",
      check: [],
      fields: { customer: "Example Transport", fuel: "Diesel", ...fields },
    });
    const late = entry({
      date: "2026-06-05",
      reg: "kab 2b",
      litres: "50",
      amount: "9000",
      entry: "supplied",
    });
    const pay = entry({ date: "2026-06-03", amount: "4000", entry: "payment" });
    const clients = withCustomerFuel(withCustomerFuel({}, late), pay);
    const c = clients["Example Transport"];
    expect(c.rows.map((r: any) => [r.reg, r.amount, r.debt])).toEqual([
      ["PAYMENT", -4000, -4000],
      ["KAB 2B", 9000, 5000],
    ]);
    expect(c.totals.balanceDue).toBe(5000);
    // The same customer typed another way is not a second customer.
    const again = { ...late.fields, customer: "EXAMPLE TRANSPORT." };
    expect(
      Object.keys(withCustomerFuel(clients, { ...late, fields: again })),
    ).toHaveLength(1);
    expect(findSaved(late, { ...empty, clients })).toBeTruthy();
  });
  it("compares only today's tank reading with the book", () => {
    const r = (date: string) =>
      readingOf(
        {
          id: "t",
          kind: "tank",
          check: [],
          fields: { date, fuel: "Diesel", litres: "900" },
        },
        1000,
        today,
        "x",
      );
    expect(r(today)).toMatchObject({ status: "variance", variancePct: -10 });
    expect(r("2026-06-01")).toMatchObject({ status: "ok", expectedLevel: 0 });
  });
  it("keeps the deductions of a payroll sheet", () => {
    const e = employeeOf(
      {
        id: "e",
        kind: "employee",
        check: [],
        fields: { name: "Jo Test", salary: "20000" },
        extra: { employee: { sha_amount: 500, kra_pin: "P1" } },
      },
      0,
      "x",
    );
    expect(e).toMatchObject({
      first_name: "Jo",
      last_name: "Test",
      net_pay: 19500,
      kra_pin: "P1",
    });
  });
});

describe("reading a file", () => {
  it("reads CSV dates day first, without AI", async () => {
    const f = new File(
      ["Date,Description,Amount\n03/04/2026,Rent,5000\n"],
      "x.csv",
      { type: "text/csv" },
    );
    const r = await readDocument(f, { today });
    expect(r.items[0].fields).toMatchObject({
      date: "2026-04-03",
      category: "rent",
    });
    expect(reader.readAnyDocument).not.toHaveBeenCalled();
  });
  it("sends the words of a Word file, and leaves out what the screen reads", async () => {
    reader.readAnyDocument.mockResolvedValueOnce(ai);
    const xml =
      '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Delivery of 10,000 litres today</w:t></w:r></w:p></w:body></w:document>';
    const f = new File(
      [zipSync({ "word/document.xml": strToU8(xml) }) as BlobPart],
      "note.docx",
    );
    const r = await readDocument(f, { today, handled: ["expense"] });
    expect(r.items.map((i) => i.kind)).toEqual(["delivery", "supplier"]);
    const sent = reader.readAnyDocument.mock.calls[0][0] as File;
    expect(await sent.text()).toContain("10,000 litres");
  });
  it("still reads printed text when the AI does not answer", async () => {
    reader.readAnyDocument.mockRejectedValueOnce(new Error("down"));
    const f = new File(
      ["EXAMPLE SHOP\nReceipt No: 9\n01/06/2026\nTOTAL 300.00"],
      "r.txt",
      { type: "text/plain" },
    );
    const r = await readDocument(f, { today });
    expect(r).toMatchObject({ onDevice: true, reason: "down" });
    expect(r.items[0].fields.amount).toBe("300");
  });
  it("does not try videos and archives", () => {
    expect(canRead(new File(["x"], "a.mp4", { type: "video/mp4" }))).toBe(
      false,
    );
    expect(canRead(new File(["x"], "a.zip"))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { statementBetween } from "@/react-app/lib/delivery-ledger";
import {
  addEntry,
  agingOf,
  removeEntry,
} from "@/react-app/lib/customer-ledger";
import { resolveContractPrice } from "@/react-app/lib/contract-pricing";
import {
  amountInWords,
  buildInvoicePdf,
  buildReceiptPdf,
} from "@/react-app/lib/invoice-pdf";
import {
  balanceOf,
  dueOf,
  paidOf,
  stateOf,
  sumsOf,
  withoutPayment,
  withPayment,
} from "@/react-app/lib/invoices";
import { generateCardNumber } from "@/react-app/lib/loyaltyProgram";
import {
  asMember,
  defaultRules,
  pointsForSale,
  samePhone,
  tierFor,
  toNextTier,
} from "@/react-app/lib/loyalty-member";

const inv = {
  date: "2026-12-01",
  dueDate: "2026-12-15",
  totalAmount: 1000,
  status: "unpaid" as const,
};
const pay = (amount: number, id = "p") => ({
  id,
  amount,
  date: "2026-12-05",
  method: "Cash",
});

describe("invoices", () => {
  it("adds up lines and tax to the cent", () => {
    expect(
      sumsOf(
        [
          { qty: 3, price: 33.333 },
          { qty: "2", price: "10.5" },
        ],
        16,
      ),
    ).toEqual({ subtotal: 121, tax: 19.36, total: 140.36 });
    expect(sumsOf([{ qty: undefined, price: 5 }], 0).total).toBe(0);
  });

  it("goes from unpaid to part paid to paid, and back", () => {
    expect(stateOf(inv, "2026-12-10")).toBe("unpaid");
    const part = withPayment(inv, pay(400));
    expect([balanceOf(part), stateOf(part, "2026-12-10")]).toEqual([
      600,
      "part",
    ]);
    expect(stateOf(part, "2026-12-16")).toBe("overdue");
    const all = withPayment(part, pay(600, "q"));
    expect([all.status, balanceOf(all)]).toEqual(["paid", 0]);
    const back = withoutPayment(all, "q");
    expect([back.status, balanceOf(back)]).toEqual(["unpaid", 600]);
  });

  it("understands invoices from before payments were kept", () => {
    const old = { ...inv, status: "paid" as const };
    expect([paidOf(old), balanceOf(old)]).toEqual([1000, 0]);
    expect(dueOf({ date: "2026-12-10" })).toBe("2027-01-09");
    expect(balanceOf({ ...inv, status: "void" })).toBe(0);
  });

  it("writes amounts in words", () => {
    expect(amountInWords(1234.5, "KES")).toBe(
      "Kenya Shillings One Thousand Two Hundred Thirty Four and Fifty Cents Only.",
    );
    expect(amountInWords(9.999, "KES")).toBe("Kenya Shillings Ten Only.");
  });

  it("makes a PDF in every look, over more pages when needed", async () => {
    for (const invoiceTemplate of ["classic", "minimal", "bold"] as const) {
      const pdf = await buildInvoicePdf({
        documentType: "invoice",
        invoiceNumber: "INV-1",
        customerName: "Test & Co",
        currency: "KES",
        invoiceItems: Array.from({ length: 60 }, (_, i) => ({
          desc: `Item ${i}`,
          qty: 1,
          price: 10,
          total: 10,
        })),
        taxRate: 16,
        amountPaid: 100,
        stamp: "Paid",
        notes: "a\nb",
        invoiceTemplate,
      });
      expect(pdf.filename).toBe("INVOICE_INV-1_Test_Co.pdf");
      expect(pdf.blob.size).toBeGreaterThan(5000);
    }
    const receipt = await buildReceiptPdf({
      receiptNumber: "RCT-0001",
      receiptDate: "2026-12-01",
      customerName: "Test",
      items: [{ description: "Fuel", details: "10 L", quantity: 1, rate: 5 }],
      taxEnabled: false,
      taxRate: 16,
    });
    expect(receipt.filename).toBe("RECEIPT_RCT-0001_Test.pdf");
  });
});

describe("fuel statement", () => {
  const rows = [
    { date: "C/O", reg: "Carried Over Debt", amount: 100, litres: 0 },
    { date: "2026-11-20", reg: "KAA 1", amount: 200, litres: 2 },
    { date: "2026-12-02", reg: "KAA 1", amount: 300, litres: 3 },
    { date: "2026-12-09", reg: "PAYMENT", amount: -250, litres: 0 },
    { date: "2027-01-01", reg: "KAA 1", amount: 50, litres: 1 },
  ] as any[];
  const sheet = {
    columns: [],
    rows,
    totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
  };
  it("brings forward what was owed before", () => {
    const p = statementBetween(sheet, "2026-12-01", "2026-12-31");
    expect(p).toMatchObject({
      brought: 300,
      supplied: 3,
      paid: 250,
      balance: 350,
    });
    expect(p.rows.map((r) => r.debt)).toEqual([600, 350]);
  });
  it("shows everything without days", () => {
    expect(statementBetween(sheet, "", "")).toMatchObject({
      brought: 0,
      balance: 400,
    });
  });
});

describe("credit account", () => {
  const account = {
    id: "a",
    customerName: "X",
    balanceUsed: 0,
    creditLimit: 1000,
    paymentTerms: 30,
  } as any;
  it("keeps the balance equal to its entries", () => {
    const one = addEntry([account], [], "a", {
      type: "purchase",
      amount: 500,
      date: "2026-11-01",
    } as any);
    const two = addEntry(one.accounts, one.txns, "a", {
      type: "payment",
      amount: 200,
      date: "2026-11-10",
    } as any);
    expect(two.accounts[0].balanceUsed).toBe(300);
    const age = agingOf(two.accounts[0], two.txns, "2026-12-20");
    expect(age.overdue).toBe(300);
    const gone = removeEntry(
      two.accounts,
      two.txns,
      two.txns.find((t) => t.type === "payment")!.id,
    );
    expect(gone.accounts[0].balanceUsed).toBe(500);
  });
});

describe("loyalty", () => {
  const rules = defaultRules("s1");
  it("finds one phone number in every way it is written", () => {
    expect(samePhone("0712 345 678", "+254712345678")).toBe(true);
    expect(samePhone("0712345678", "0712345679")).toBe(false);
    expect(samePhone("", "")).toBe(false);
  });
  it("moves members up by points ever earned, and never down by using them", () => {
    const silver = rules.tierThresholds.Silver;
    const m = asMember(
      { id: "m", name: "M", points: 0, lifetimePoints: silver } as any,
      "s1",
      rules,
    );
    expect(tierFor(m, rules)).toBe("Silver");
    expect(toNextTier(m, rules)?.tier).toBe("Gold");
  });
  it("makes card numbers that end in a digit, and repairs old ones", () => {
    expect(generateCardNumber("s1", 34, 1)).toMatch(/^FP34000001\d$/);
    const old = { id: "m", name: "M", cardNumber: "FP34000001NaN" } as any;
    expect(asMember(old, "s1", rules).cardNumber).toBe(
      generateCardNumber("s1", 34, 1),
    );
  });
  it("gives points for a sale, more for a higher tier", () => {
    const sale = [{ fuel: "petrol", litres: 20 }];
    const points = (t: "Bronze" | "Gold") =>
      pointsForSale(sale, t, rules, null, "2026-12-01").points;
    expect(points("Bronze")).toBe(20 * rules.pointsPerLiter);
    expect(points("Gold")).toBe(
      Math.floor(20 * rules.pointsPerLiter * rules.pointsMultiplier.Gold),
    );
  });
});

it("finds an agreed price under any name of the fuel", () => {
  const rules = [
    { id: "1", customer: "Lake Co", fuelType: "petrol", price: 190 },
  ];
  expect(resolveContractPrice("lake co", "Super Petrol", 200, rules)).toBe(190);
  expect(resolveContractPrice("lake co", "Diesel", 210, rules)).toBe(210);
});

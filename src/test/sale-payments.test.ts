import { describe, expect, it } from "vitest";
import {
  kraPaymentCode,
  leftToPay,
  likelyCash,
  methodOf,
  mpesaOnFuel,
  paidBy,
  readMpesaCode,
  takings,
  usedBy,
  type SalePayment,
} from "@/react-app/lib/sale-payments";
import { historyWithoutSale } from "@/react-app/lib/pos-delete";
import { shiftForTime } from "@/react-app/lib/dates";

const split: SalePayment[] = [
  { method: "cash", amount: 500, given: 1000, change: 500 },
  { method: "mpesa", amount: 1499.6, charged: 1500, reference: "TAB1CD2EF3" },
];

describe("how a sale is paid", () => {
  it("adds up the parts", () => {
    expect(leftToPay(1999.6, split)).toBe(0);
    expect(leftToPay(1999.6, [split[0]])).toBe(1499.6);
    expect(methodOf(split)).toBe("split");
    expect(methodOf([split[1]])).toBe("mpesa");
    expect(
      paidBy({ total: 1999.6, paymentMethod: "split", payments: split }),
    ).toBe("Cash + M-PESA");
  });

  it("reads sales from before parts existed", () => {
    expect(
      takings([
        { total: 100, paymentMethod: "card" },
        { total: 50, paymentMethod: "" },
        { total: 1999.6, paymentMethod: "split", payments: split },
      ]),
    ).toEqual({ cash: 550, mpesa: 1499.6, card: 100, bank: 0, credit: 0 });
  });

  it("counts M-PESA for the fuel first", () => {
    const items = [{ fuelType: "Diesel", total: 1000 }, { total: 999.6 }];
    expect(
      mpesaOnFuel({
        total: 1999.6,
        paymentMethod: "split",
        payments: split,
        items,
      }),
    ).toBe(1000);
    expect(mpesaOnFuel({ total: 1999.6, paymentMethod: "cash", items })).toBe(
      0,
    );
  });

  it("offers likely notes", () => {
    expect(likelyCash(1340)).toEqual([1340, 1350, 1400, 1500, 2000]);
  });

  it("tells KRA the right way of paying", () => {
    expect(kraPaymentCode(split)).toBe("07");
    expect(kraPaymentCode([split[0]])).toBe("01");
    expect(kraPaymentCode([split[0], { method: "credit", amount: 1 }])).toBe(
      "03",
    );
  });
});

describe("M-PESA codes", () => {
  it("reads the code and amount of a message", () => {
    expect(
      readMpesaCode(
        "TAB1CD2EF3 Confirmed. You have received Ksh1,500.00 from JANE TEST 0700000000 on 2/1/27 at 9:15 AM",
      ),
    ).toEqual({ code: "TAB1CD2EF3", amount: 1500, sender: "JANE TEST" });
  });
  it("takes a code by itself and refuses words", () => {
    expect(readMpesaCode("tab1cd2ef3").code).toBe("TAB1CD2EF3");
    expect(readMpesaCode("confirmed i paid").code).toBeNull();
    expect(readMpesaCode("STATIONERY").code).toBeNull();
    expect(readMpesaCode("0712345678").code).toBeNull();
  });
  it("finds the sale that used one", () => {
    const sales = [
      {
        total: 1,
        paymentMethod: "split",
        payments: split,
        invoiceNumber: "A1",
      },
    ];
    expect(usedBy("tab1cd2ef3", sales)?.invoiceNumber).toBe("A1");
    expect(usedBy("TAB1CD2EF4", sales)).toBeUndefined();
  });
});

it("deleting a part-paid sale takes only its M-PESA off the till", () => {
  const at = new Date(2027, 0, 2, 10).toISOString();
  const { date, shift } = shiftForTime(new Date(at));
  const key = `${date}_${shift}`;
  const out = historyWithoutSale(
    {
      [key]: {
        tillPayment: 5000,
        posSales: {
          byTypeLitres: { Diesel: 10 },
          byTypeAmount: { Diesel: 2000 },
        },
      },
    },
    {
      id: "1",
      timestamp: at,
      paymentMethod: "split",
      payments: [
        { method: "cash", amount: 1200 },
        { method: "mpesa", amount: 800 },
      ],
      items: [{ fuelType: "Diesel", litres: 10, quantity: 1, total: 2000 }],
    },
  );
  expect(out[key].tillPayment).toBe(4200);
});

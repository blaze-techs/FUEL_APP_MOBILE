import { describe, expect, it } from "vitest";
import {
  letterText,
  NO_PAY,
  payDetails,
  payMethods,
} from "@/react-app/lib/reminder-letter";
import { newOnes, withoutDetails } from "@/react-app/lib/new-credit";
import {
  nextTime,
  planReminder,
} from "@/react-app/lib/scheduled-reminder-service";

const facts = { name: "Acme", amount: "KES 1,000.00", station: "Test Station" };

describe("reminder letter", () => {
  it("has no line without something in it", () => {
    const t = letterText({ ...facts, pay: NO_PAY });
    expect(t).not.toMatch(/undefined|N\/A|Till|Bank/);
    expect(
      letterText({ ...facts, pay: { ...NO_PAY, till: "123456" } }),
    ).toContain("Till number: 123456");
  });
  it("keeps the way to pay until it is changed", () => {
    const others = [{ till: "" }, { till: "111", bank: "Old Bank" }];
    expect(payDetails(null, others)).toMatchObject({
      till: "111",
      bank: "Old Bank",
    });
    // Emptied on purpose: it does not come back from an old letter.
    expect(payDetails({ till: "222", bank: "" }, others)).toMatchObject({
      till: "222",
      bank: "",
    });
    expect(payMethods({ ...NO_PAY, bank: "Some Bank" })).toEqual([]);
  });
});

describe("credit written down anywhere", () => {
  const debt = (name: string, over = {}) =>
    ({ name, phone: "", email: "", owed: 100, invoices: 0, ...over }) as any;
  const plan = planReminder(
    {
      name: "Full",
      contact: "0700",
      method: "sms",
      currency: "KES",
      every: "month",
      time: "08:30",
      dayOfMonth: 5,
    },
    Date.parse("2027-01-10T10:00:00"),
  );
  it("finds who has no account, number or reminder", () => {
    const list = [
      debt("No account"),
      debt("Full", { accountId: "1", phone: "0700" }),
      debt("No plan", { accountId: "2", phone: "0700" }),
      debt("Paid", { owed: 0 }),
    ];
    const missing = withoutDetails(list, [plan]);
    expect(missing.map((c) => c.name)).toEqual(["No account", "No plan"]);
    expect(newOnes(missing, { known: ["no  ACCOUNT"] })).toHaveLength(1);
  });
  it("plans the reminder for the chosen time", () => {
    const at = new Date(plan.nextFireAt!);
    expect([
      at.getMonth(),
      at.getDate(),
      at.getHours(),
      at.getMinutes(),
    ]).toEqual([1, 5, 8, 30]);
    const once = planReminder(
      {
        name: "A",
        contact: "1",
        method: "sms",
        currency: "",
        every: "once",
        time: "09:00",
        date: "2027-02-09",
      },
      Date.parse("2027-01-10T10:00:00"),
    );
    expect(once.recurring).toBe(false);
    expect(new Date(nextTime(once, once.createdAt)!).getDate()).toBe(9);
  });
});

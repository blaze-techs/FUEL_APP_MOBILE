import { describe, expect, it } from "vitest";
import { lawDeductions } from "@/react-app/lib/kenya-payroll";
import {
  clashingLeave,
  joinStaff,
  leaveDays,
  minutesLate,
  shiftProblem,
  workedHours,
  workerResults,
  type LeaveRequest,
  type Shift,
} from "@/react-app/lib/team";
import {
  hoursOf,
  projectTotals,
  fullProject,
  fullEntry,
  stopped,
} from "@/react-app/lib/projects";
import { allSpending } from "@/react-app/lib/spending";
import { describeChange, withActivities } from "@/react-app/lib/activity-log";
import { dialable, sameNumber } from "@/react-app/lib/phone";
import {
  fillIn,
  missingFor,
  messageLink,
  smsParts,
} from "@/react-app/lib/messaging";
import { joinPeople } from "@/react-app/hooks/usePeople";
import { parseCsv } from "@/react-app/lib/forecourt-features";

const shift = (d: Partial<Shift>): Shift => ({
  id: "s1",
  employeeName: "Asha",
  role: "",
  date: "2026-12-10",
  startTime: "06:00",
  endTime: "18:00",
  shiftType: "day",
  pumpAssigned: "",
  status: "scheduled",
  notes: "",
  ...d,
});

describe("deductions by law in Kenya", () => {
  it("works out a month of 50,000", () => {
    const d = lawDeductions(50_000);
    expect(d).toMatchObject({ nssf: 3000, sha: 1375, housingLevy: 750 });
    // 44,875 is taxed: 2,400 + 2,083.25 + 3,762.60 less 2,400.
    expect(d.taxable).toBe(44_875);
    expect(d.paye).toBeCloseTo(5845.85, 2);
  });
  it("takes no tax from low pay, and at least 300 for SHA", () => {
    expect(lawDeductions(8_000)).toMatchObject({
      paye: 0,
      sha: 300,
      nssf: 480,
    });
    expect(lawDeductions(0).total).toBe(0);
  });
  it("stops NSSF at its upper limit", () => {
    expect(lawDeductions(500_000).nssf).toBe(6480);
  });
});

describe("staff", () => {
  it("joins the shift plan and Payroll into one person", () => {
    const staff = joinStaff(
      [{ id: "e1", name: "Asha K", phone: "" }],
      [
        { id: 1, employee_id: "P1", full_name: "ASHA K", phone: "0700" },
        { id: 2, employee_id: "P2", full_name: "Brian M" },
      ],
    );
    expect(staff.map((s) => s.name)).toEqual(["Asha K", "Brian M"]);
    expect(staff[0]).toMatchObject({ payrollId: "P1", phone: "0700" });
  });
  it("counts hours past midnight and a late start", () => {
    const night = shift({
      startTime: "18:00",
      endTime: "06:00",
      shiftType: "night",
      status: "completed",
    });
    expect(workedHours(night)).toBe(12);
    const late = shift({
      status: "active",
      checkIn: new Date("2026-12-10T06:45:00").toISOString(),
    });
    expect(minutesLate(late)).toBe(45);
  });
  it("does not plan somebody twice or during leave", () => {
    const first = shift({});
    expect(
      shiftProblem(
        shift({ id: "s2", startTime: "17:00", endTime: "20:00" }),
        [first],
        [],
      ),
    ).toMatch(/already works/);
    const leave = [
      {
        id: "l1",
        employeeName: "asha",
        startDate: "2026-12-09",
        endDate: "2026-12-12",
        status: "approved",
      } as LeaveRequest,
    ];
    expect(shiftProblem(shift({}), [], leave)).toMatch(/on leave/);
    expect(
      clashingLeave(leave, {
        employeeName: "Asha",
        startDate: "2026-12-12",
        endDate: "2026-12-20",
      }),
    ).toBeTruthy();
  });
  it("counts the days of leave that the kind counts", () => {
    // 7 December 2026 is a Monday.
    expect(leaveDays("2026-12-07", "2026-12-20")).toBe(14);
    expect(leaveDays("2026-12-07", "2026-12-20", "no-sunday")).toBe(12);
    expect(leaveDays("2026-12-07", "2026-12-20", "weekdays")).toBe(10);
  });
  it("shares the sales of a pump between two people on it", () => {
    const history = {
      "2026-12-10_Day": {
        fuelPumpsByType: {
          petrol: [{ id: "P1", name: "Pump 1", salesL: 100, salesKsh: 18000 }],
        },
      },
    };
    const r = workerResults(
      [
        shift({ pumpAssigned: "P1", status: "completed" }),
        shift({
          id: "s2",
          employeeName: "Brian",
          pumpAssigned: "P1",
          status: "completed",
        }),
      ],
      history,
      "2026-12-01",
      "2026-12-31",
    );
    expect(r.map((x) => x.amount)).toEqual([9000, 9000]);
  });
});

describe("projects", () => {
  const p = fullProject({ id: "p1", name: "Canopy", budget: 1000, rate: 500 });
  it("keeps the time of a timer and never counts days of a forgotten one", () => {
    const t = fullEntry({
      id: "t",
      projectId: "p1",
      status: "running",
      startedAt: "2026-12-01T08:00:00Z",
    });
    expect(hoursOf(t, Date.parse("2026-12-01T10:30:00Z"))).toBe(2.5);
    expect(hoursOf(t, Date.parse("2026-12-09T08:00:00Z"))).toBe(16);
    expect(stopped(t, Date.parse("2026-12-01T09:00:00Z"))).toMatchObject({
      status: "stopped",
      hours: 1,
    });
  });
  it("adds its costs from Expenses", () => {
    const t = projectTotals(
      p,
      [fullEntry({ projectId: "p1", hours: 2 })],
      [{ amount: 1200, reference: "p1", description: "" }],
    );
    expect(t).toMatchObject({
      worth: 1000,
      cost: 1200,
      left: -200,
      unbilled: 2,
    });
  });
});

describe("spending", () => {
  it("shows shift expenses, and counts a delivery written in both once", () => {
    const all = allSpending({
      expenses: [
        {
          id: "e1",
          date: "2026-12-10",
          amount: 1000,
          reference: "INV9",
          category: "fuel_purchase",
          status: "approved",
        },
      ],
      history: {
        "2026-12-10_Day": { expenses: [{ desc: "Lunch", amount: 500 }] },
      },
      deliveries: [
        { id: "d1", date: "2026-12-10", invoiceNo: "INV9", totalAmount: 1000 },
        { id: "d2", date: "2026-12-11", quantity: 10, rate: 150 },
      ],
    });
    expect(
      all.filter((s) => s.source === "delivery").map((s) => s.amount),
    ).toEqual([1500]);
    expect(all.find((s) => s.source === "shift")).toMatchObject({
      amount: 500,
      category: "salaries",
      counted: true,
    });
  });
});

describe("audit trail", () => {
  it("says what changed, and never a secret", () => {
    const [c] = describeChange(
      "expenses_data",
      [{ id: "1", description: "Lunch", amount: 100 }],
      [{ id: "1", description: "Lunch", amount: 250 }],
    );
    expect(c).toMatchObject({
      action: "changed",
      details: "amount: 100 to 250",
    });
    const secret = describeChange(
      "integration_connectors",
      { a: { id: "a", apiKey: "old" } },
      { a: { id: "a", apiKey: "new" } },
    );
    expect(JSON.stringify(secret)).not.toMatch(/old|new/);
  });
  it("keeps typing in one field as one change", () => {
    const line = (at: string, details: string) =>
      ({
        id: at,
        at,
        by: "QA",
        area: "Expenses",
        tab: "",
        action: "changed",
        what: "expense Lunch",
        details,
      }) as any;
    const out = withActivities(
      [line("2026-12-10T08:00:00Z", "amount: 1 to 10")],
      [line("2026-12-10T08:00:30Z", "amount: 1 to 100")],
    );
    expect(out).toHaveLength(1);
    expect(out[0].details).toBe("amount: 1 to 100");
  });
});

describe("phone and messages", () => {
  it("puts the country code on a local number only", () => {
    expect(dialable("0722 000 111")).toBe("+254722000111");
    expect(dialable("722000111")).toBe("+254722000111");
    expect(dialable("+255 712 000 111")).toBe("+255712000111");
    expect(dialable("*334#")).toBe("*334#");
    expect(dialable("112")).toBe("112");
    expect(sameNumber("0722000111", "+254722000111")).toBe(true);
  });
  it("fills in names and counts the parts of an SMS", () => {
    expect(fillIn("Hello {name}, {balance}", { name: "Asha" })).toBe(
      "Hello Asha, ",
    );
    expect(smsParts("a".repeat(161)).parts).toBe(2);
    expect(smsParts("ש".repeat(71)).parts).toBe(2);
    expect(messageLink("whatsapp", { to: "0722000111", text: "Hi" })).toBe(
      "https://wa.me/254722000111?text=Hi",
    );
  });
  it("says what a message service still needs", () => {
    expect(
      missingFor({ smsEnabled: true, smsProvider: "africa-talking" }, "sms"),
    ).toEqual(["API key", "Username"]);
  });
  it("joins one person from several tabs, but not two who share a phone", () => {
    const people = joinPeople(
      [
        { group: "customer", people: [{ name: "Asha", phone: "0722000111" }] },
        { group: "member", people: [{ name: "asha", phone: "" }] },
        { group: "staff", people: [{ name: "Brian", phone: "0722000111" }] },
      ],
      () => 0,
    );
    expect(people.map((p) => p.groups)).toEqual([
      ["customer", "member"],
      ["staff"],
    ]);
  });
  it("reads a CSV with quotes and semicolons", () => {
    expect(parseCsv('Name;Phone\n"Otieno; J";0700\n')).toEqual([
      ["Name", "Phone"],
      ["Otieno; J", "0700"],
    ]);
  });
});

import { describe, expect, it } from "vitest";
import {
  endOfTerm,
  fromReader,
  fromWords,
} from "@/react-app/lib/agreement-reader";
import {
  agreementState,
  noticeBy,
  normalizeAgreements,
  yearlyValue,
  type Agreement,
} from "@/react-app/lib/agreements-service";
import {
  datesOf,
  doneKey,
  dueList,
  standardDeadlines,
} from "@/react-app/lib/compliance-deadlines";

const lease = `LEASE AGREEMENT
This lease is made on the 3rd day of March 2026 between Mara Plots Limited (hereinafter the Landlord) and QA Station of P.O. Box 1 (the Tenant).
The lease is for a period of two (2) years commencing 1st April 2026.
The Tenant pays a rent of KSh 45,000/= per month in advance.
Either party may end it with three (3) months written notice.
Contact: mara@example.test, 0722 000 111`;

describe("reading an agreement", () => {
  it("finds the details in the words, and says what it worked out", () => {
    const r = fromWords(lease, ["QA Station"]);
    expect(r.found).toMatchObject({
      title: "LEASE AGREEMENT",
      kind: "lease",
      clientName: "Mara Plots Limited",
      startDate: "2026-04-01",
      endDate: "2028-03-31",
      value: 45000,
      currency: "KES",
      valuePer: "month",
      noticeDays: 90,
      clientEmail: "mara@example.test",
    });
    expect(r.check.join()).toMatch(/24 months/);
    expect(r.other).toBe(false);
  });
  it("names what is missing and never fills it in", () => {
    const r = fromWords("Agreement to help each other", []);
    expect(r.found.value).toBeNull();
    expect(r.missing).toEqual(
      expect.arrayContaining(["amount", "last day", "other party"]),
    );
  });
  it("takes the other side, not the station, from the online reader", () => {
    const r = fromReader(
      {
        is_agreement: true,
        title: "Supply",
        kind: "supply",
        parties: [
          { name: "QA STATION", role: "Buyer" },
          { name: "Rift Oil Ltd", phone: "0700" },
        ],
        start_date: "2026-01-31",
        term_months: 1,
        value: "1,200,000",
        value_per: "once",
        signed: true,
        signed_by: ["J. Ekai"],
        signed_date: "2026-01-30",
        uncertain: ["notice_days"],
      },
      ["QA Station"],
    );
    expect(r.found).toMatchObject({
      clientName: "Rift Oil Ltd",
      endDate: "2026-02-27",
      value: 1200000,
      status: "signed",
      signerName: "J. Ekai",
    });
    expect(r.check).toContain("notice days");
  });
  it("drops a last day before the first, and dates that do not exist", () => {
    const r = fromReader(
      { start_date: "2026-05-01", end_date: "2025-05-01" },
      [],
    );
    expect(r.found.endDate).toBeNull();
    expect(
      fromReader({ start_date: "2026-02-31" }, []).found.startDate,
    ).toBeNull();
  });
  it("ends a term the day before", () => {
    expect(endOfTerm("2026-01-01", 12)).toBe("2026-12-31");
    expect(endOfTerm("2026-08-31", 6)).toBe("2027-02-27");
  });
});

describe("agreements over time", () => {
  const a = (d: Partial<Agreement>) =>
    normalizeAgreements([{ id: "1", title: "T", status: "signed", ...d }])[0];
  it("warns before the notice day, not only before the end", () => {
    const x = a({ endDate: "2026-12-31", noticeDays: 90 });
    expect(noticeBy(x)).toBe("2026-10-02");
    expect(agreementState(x, "2026-07-01")).toBe("active");
    expect(agreementState(x, "2026-08-10")).toBe("soon");
    expect(agreementState(x, "2027-01-01")).toBe("over");
    expect(agreementState({ ...x, renews: true }, "2027-01-01")).toBe("active");
  });
  it("keeps the fields of a newer app version", () => {
    expect(a({ value: 10, valuePer: "month" })).toMatchObject({ value: 10 });
    expect(yearlyValue(a({ value: 10, valuePer: "month" }))).toBe(120);
  });
});

describe("compliance deadlines", () => {
  const by = (id: string) => standardDeadlines("KE").find((d) => d.id === id)!;
  it("finds the days", () => {
    expect(datesOf(by("vat"), "2027-01-01", "2027-03-01")).toEqual([
      "2027-01-20",
      "2027-02-20",
    ]);
    // 1 January 2027 is a Friday.
    expect(datesOf(by("ahl"), "2027-01-01", "2027-01-31")).toEqual([
      "2027-01-13",
    ]);
    expect(datesOf(by("instalment"), "2027-01-01", "2027-12-31")).toEqual([
      "2027-04-20",
      "2027-06-20",
      "2027-09-20",
      "2027-12-20",
    ]);
  });
  it("is late until it is ticked for that date only", () => {
    const paye = [by("paye")];
    const list = dueList(paye, {}, "2027-01-12", 30);
    expect(list[0]).toMatchObject({ at: "2027-01-09", days: -3 });
    const done = {
      [doneKey("paye", "2027-01-09")]: { on: "2027-01-08", by: "QA" },
    };
    const after = dueList(paye, done, "2027-01-12", 30);
    expect(after[0].done).toBeTruthy();
    expect(after[1].done).toBeUndefined();
  });
});

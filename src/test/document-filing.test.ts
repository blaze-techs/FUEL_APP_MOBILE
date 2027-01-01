import { describe, expect, it } from "vitest";
import {
  categoryOfText,
  factsOf,
  likeness,
  monthIn,
  partyKey,
  placeFor,
  shownTags,
  tagsOf,
  type Facts,
  type Filed,
} from "@/react-app/lib/document-filing";

const NOTE = `RIFT FUELS LIMITED
DELIVERY NOTE No. 4471
Date: 03/12/2026
Delivered to: Test Station
Truck Reg: KAA 001A   Seal No 8831
Super Petrol 10,000 litres`;
const facts = (text: string, name = "scan001.pdf", more = {}): Facts =>
  factsOf({
    name,
    text,
    uploaded: "2027-01-01",
    own: ["Test Station"],
    ...more,
  });
const filed = (id: string, f: Facts, folderPath: string): Filed => ({
  id,
  category: f.category,
  tags: tagsOf(f),
  folderPath,
});

describe("what a document is", () => {
  it("knows the kind by its words, not by its file name", () => {
    expect(categoryOfText(NOTE, "IMG_0001.pdf")).toBe("Delivery Note");
    expect(
      categoryOfText("TAX INVOICE\nInvoice No: 88\nBill to: X\nSubtotal 400"),
    ).toBe("Invoice");
    expect(categoryOfText("PAYSLIP December 2026\nBasic pay\nNSSF\nPAYE")).toBe(
      "Payroll",
    );
    expect(
      categoryOfText(
        "LEASE AGREEMENT made between A and B. The tenant shall pay rent.",
      ),
    ).toBe("Legal");
    expect(
      categoryOfText("Certificate of Quality\nDensity at 15C\nFlash point"),
    ).toBe("Fuel Document");
  });

  it("does not take a part of a word for a sign", () => {
    // "sha" in "shall" and "vat" in "private" used to sort these wrongly.
    expect(categoryOfText("We shall keep this private and elevated.")).toBe(
      "General",
    );
  });

  it("falls back to the file name", () => {
    expect(categoryOfText("", "business_permit_2026.jpg")).toBe("Compliance");
  });

  it("reads who it is from, the month, and never names the station", () => {
    const f = facts(NOTE);
    expect(partyKey(f.party)).toBe("rift fuels");
    expect(f.month).toBe("2026-12");
    expect(
      facts("TAX INVOICE\nInvoice No 1\nCustomer: Test Station").party,
    ).toBe("");
    expect(monthIn("Paid on 31/01/2027 and 2027-01-02, printed 1/2/26")).toBe(
      "2027-01",
    );
    expect(partyKey("RIFT FUELS (K) LTD.")).toBe(
      partyKey("Rift Fuels Limited"),
    );
  });

  it("prefers what the reader found", () => {
    const f = factsOf({
      name: "photo.jpg",
      uploaded: "2027-01-01",
      about: {
        type: "permit",
        title: "Single business permit",
        party: "Turkana County",
        date: "2026-07-01",
        words: ["permit"],
      },
    });
    expect(f).toMatchObject({
      category: "Compliance",
      party: "Turkana County",
      month: "2026-07",
      summary: "Single business permit",
    });
  });
});

describe("where it goes", () => {
  const one = facts(NOTE);
  const two = facts(NOTE.replace("4471", "4502").replace("LIMITED", "LTD"));

  it("makes a folder for the first, and uses it for the next", () => {
    const first = placeFor(one, []);
    expect(first.folder).toBe("Delivery Notes/Rift Fuels Limited");
    expect(placeFor(two, [filed("1", one, first.folder)]).folder).toBe(
      first.folder,
    );
  });

  it("follows a folder that was renamed or moved", () => {
    expect(placeFor(two, [filed("1", one, "Suppliers/Rift")]).folder).toBe(
      "Suppliers/Rift",
    );
    const other = { ...two, party: "Lake Oil" };
    expect(placeFor(other, [filed("1", one, "Suppliers/Rift")]).folder).toBe(
      "Suppliers/Lake Oil",
    );
  });

  it("keeps reports by month", () => {
    const shift = (d: string) =>
      facts(`SHIFT REPORT ${d}\nNozzle 1 Top reading`, "r.txt");
    expect(placeFor(shift("05/12/2026"), []).folder).toBe(
      "Sales Reports/2026-12",
    );
    expect(placeFor(shift("05/01/2027"), []).folder).toBe(
      "Sales Reports/2027-01",
    );
  });

  it("puts two documents about the same thing in a folder of their own", () => {
    const a = facts("Football tournament fixtures, teams, referees, trophies");
    const b = facts("Football tournament results, teams, referees, winners");
    const c = facts("Solar panels, batteries, inverter wiring diagram");
    expect(placeFor(a, []).folder).toBe("General");
    const p = placeFor(b, [filed("a", a, "General"), filed("c", c, "General")]);
    expect(p.folder).toMatch(/^General\/\w+ \w+$/);
    expect(p.along).toEqual(["a"]);
    expect(
      placeFor(facts("Football tournament teams, referees, prizes"), [
        filed("a", a, p.folder),
        filed("b", b, p.folder),
      ]).folder,
    ).toBe(p.folder);
    expect(placeFor(c, [filed("a", a, "General")]).folder).toBe("General");
  });

  it("counts likeness, and hides its own tags", () => {
    expect(likeness(["a", "b", "c"], ["a", "b", "c"])).toBe(1);
    expect(likeness(["a"], ["a"])).toBe(0);
    expect(shownTags(["pdf", ...tagsOf(one)])).toEqual(["pdf"]);
  });
});

import { describe, expect, it } from "vitest";
import { inGroups, sheetsBetween } from "@/react-app/lib/bundle-pdf";
import { docKind } from "@/react-app/lib/compliance-doc-parser";
import {
  businessIn,
  fromText,
  renewedBy,
  type IntakeItem,
} from "@/react-app/lib/document-intake";
import { whyNot, withoutTwins } from "@/react-app/lib/intake-read";
import { permitOf, renewPermit } from "@/react-app/lib/intake-save";

const today = "2027-01-01";
const permit = (name: string, expires: string): IntakeItem => ({
  id: name + expires,
  kind: "permit",
  fields: { name, issuer: "", reference: "A1", issued: "", expires },
  check: [],
});
const file = (name: string, size: number, type = "") => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("a thick PDF with many papers", () => {
  it("is read although it is bigger than 25 MB", () => {
    expect(
      whyNot(file("tender.pdf", 27_400_000, "application/pdf")),
    ).toBeNull();
    expect(whyNot(file("tender.pdf", 130_000_000, "application/pdf"))).toMatch(
      /130 MB/,
    );
    expect(whyNot(file("film.mp4", 5000, "video/mp4"))).toMatch(
      /not from this/,
    );
  });

  it("leaves out the sheet that stands between the papers", () => {
    const marks = new Map([
      [1, "a"],
      [2, "next"],
      [3, "b"],
      [4, "next"],
      [5, "b"],
      [6, "next"],
    ]);
    expect(sheetsBetween(marks)).toEqual([2, 4, 6]);
    expect(inGroups([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("knows papers that never run out", () => {
    const [i] = fromText(
      "No. CPR/2011/12345\nCERTIFICATE OF INCORPORATION\nSAMPLE FUELS LIMITED\nunder the Companies Act\nthis 17 th day of August\nTwo Thousand and Twelve\nRegistrar Of Companies",
      today,
    );
    expect(i.fields).toMatchObject({
      name: "Certificate of Incorporation",
      reference: "CPR/2011/12345",
      issued: "2012-08-17",
      expires: "",
    });
  });

  it("finds the one paper two readers saw, and joins what they know", () => {
    const a = permit("Single Business Permit", "2027-12-31");
    const b = permit("SINGLE BUSINESS PERMIT 2027", "2027-12-31");
    b.fields.issuer = "County";
    const list = withoutTwins([a, b, permit("NEMA licence", "2027-05-01")]);
    expect(list).toHaveLength(2);
    expect(list[0].fields.issuer).toBe("County");
  });

  it("renews the saved permit instead of adding a second one", () => {
    const old = [
      {
        id: "p1",
        name: "PETROLEUM BUSINESS LICENCE",
        permitType: "EPRA License",
        expiryDate: "2024-06-01",
        history: [],
      },
      {
        id: "p2",
        name: "CERTIFICATE OF FIRE COMPLIANCE",
        expiryDate: "2026-09-16",
      },
    ];
    const fire = permit("Fire Safety Compliance Certificate", "2027-09-07");
    expect(renewedBy(fire, old)?.id).toBe("p2");
    const licence = permit("Petroleum Business Licence", "2027-10-01");
    const was = renewedBy(licence, old);
    expect(was?.id).toBe("p1");
    const now = renewPermit(was, permitOf(licence, "tender.pdf"));
    expect(now).toMatchObject({
      id: "p1",
      name: "PETROLEUM BUSINESS LICENCE",
      expiryDate: "2027-10-01",
    });
    expect(now.history[0].expiryDate).toBe("2024-06-01");
    // An older paper does not go over a newer one.
    expect(
      renewedBy(permit("Petroleum Business Licence", "2020-01-01"), old),
    ).toBeNull();
    expect(docKind("EPRA Licence")).toBe("Petroleum Business Licence");
  });

  it("gathers the business details from official papers", () => {
    const b = businessIn(
      [
        "COMPANY NAME SAMPLE FUELS LIMITED\nThe Companies Act\nCPR/2011/12345",
        "Tax Compliance Certificate Taxpayer PIN : P000111222Z",
      ],
      today,
    );
    expect(b?.fields).toMatchObject({
      name: "SAMPLE FUELS LIMITED",
      pin: "P000111222Z",
      registration: "CPR/2011/12345",
    });
    expect(businessIn(["A letter"], today)).toBeNull();
  });
});

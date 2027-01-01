import { describe, expect, it } from "vitest";
import {
  judgeTest,
  normalizeCertificate,
  parseCertificateText,
  toDensity,
  toPpm,
} from "@/react-app/lib/fuel-quality";

describe("fuel quality verdict", () => {
  const good = { appearance: "clear" as const };

  it("does not fail petrol for its flash point or for what was not tested", () => {
    expect(
      judgeTest({
        ...good,
        fuelType: "PMS",
        density: 742,
        flashPoint: 0,
        sulfurContent: 0,
      }).passed,
    ).toBe(true);
  });

  it("names every limit that is missed", () => {
    const r = judgeTest({
      fuelType: "Diesel",
      density: 880,
      sulfurContent: 60,
      waterContent: 250,
      flashPoint: 40,
      appearance: "hazy",
    });
    expect(r.passed).toBe(false);
    expect(r.problems).toHaveLength(5);
  });

  it("believes a certificate that says it failed", () => {
    expect(
      judgeTest({
        ...good,
        fuelType: "Kerosene",
        density: 790,
        verdict: "fail",
      }).passed,
    ).toBe(false);
  });

  it("uses the fuel's name when the station has its own code", () => {
    expect(
      judgeTest({ ...good, fuelType: "D1", density: 750 }, "Diesel").passed,
    ).toBe(false);
  });
});

describe("reading a certificate", () => {
  it("converts units", () => {
    expect(toDensity({ value: 0.7452, unit: "kg/L" })).toBe(745.2);
    expect(toDensity({ value: 745.2, unit: "kg/m3" })).toBe(745.2);
    expect(toDensity({ value: 91, unit: "RON" })).toBeNull();
    expect(toPpm({ value: 0.0045, unit: "% m/m" })).toBe(45);
    expect(toPpm({ value: "<10", unit: "mg/kg" })).toBe(10);
  });

  it("trusts no shape and keeps what is missing empty", () => {
    expect(normalizeCertificate(null)).toEqual([]);
    expect(normalizeCertificate({ samples: [null, {}, 5] })).toEqual([]);
    const [d] = normalizeCertificate({
      samples: [
        {
          date: "03/01/2027",
          fuel: "Automotive Gas Oil",
          density: { value: 0.8412, unit: "g/cm3" },
          flash_point: { value: 151, unit: "°F" },
          water: null,
          appearance: "Clear and bright, free from haze",
          verdict: "PASS",
          uncertain: ["sulphur", "nonsense"],
        },
      ],
    });
    expect(d).toMatchObject({
      date: "2027-01-03",
      density: 841.2,
      flashPoint: 66.11,
      waterContent: null,
      sulfurContent: null,
      appearance: "clear",
      verdict: "pass",
      check: ["sulfurContent"],
    });
  });

  it("marks a density that cannot be a fuel's", () => {
    const [d] = normalizeCertificate({
      samples: [{ batch: "T1", density: { value: 84120, unit: "" } }],
    });
    expect(d.density).toBeNull();
    expect(d.check).toContain("density");
  });

  it("takes results, not limits or method numbers, from plain text", () => {
    const [d] = parseCertificateText(`
      EXAMPLE PETROLEUM LABORATORY
      CERTIFICATE OF QUALITY
      Product: Automotive Gas Oil (Diesel)
      Batch No: TK-204/27
      Supplier: Example Oil Ltd
      Date of test: 03-01-2027
      Appearance: Clear and bright
      Density @ 15 C  ASTM D4052  kg/m3  820 - 870  843.6
      Sulphur content  ISO 20846  mg/kg  max 50  38.5
      Flash point  ASTM D93  °C  min 55  67.0
      Water content  ISO 12937  mg/kg  200 max  82
      Tested by: A. Analyst
      The sample meets the specification.`);
    expect(d).toMatchObject({
      date: "2027-01-03",
      fuelType: "Automotive Gas Oil (Diesel)",
      batchNumber: "TK-204/27",
      supplier: "Example Oil Ltd",
      density: 843.6,
      sulfurContent: 38.5,
      flashPoint: 67,
      // "200 max 82" does not say which number is the result.
      waterContent: null,
      testedBy: "A. Analyst",
      verdict: "pass",
      check: ["waterContent"],
    });
  });
});

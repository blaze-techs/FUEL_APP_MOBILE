/**
 * What Kenyan law takes from a month's pay, and what the employer adds.
 *
 * Checked on 1 January 2027 against KRA's PAYE brochure for 2026 and the NSSF
 * notice for year 4 (from February 2026). A bill to lower PAYE was still before
 * Parliament on that day. Year 5 of NSSF is due in February 2027: change
 * NSSF_LIMITS when the new limits are announced.
 */
export const CHECKED_ON = "1 January 2027";

/** Monthly bands: how much of the pay, and the rate on it. */
const PAYE_BANDS: Array<[number, number]> = [
  [24_000, 0.1],
  [8_333, 0.25],
  [467_667, 0.3],
  [300_000, 0.325],
  [Infinity, 0.35],
];
const PERSONAL_RELIEF = 2_400;
const NSSF_LIMITS = { lower: 9_000, upper: 108_000, rate: 0.06 };
const SHIF = { rate: 0.0275, least: 300 };
const HOUSING_LEVY = 0.015;
const NITA = 50;

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LawDeductions {
  gross: number;
  nssf: number;
  sha: number;
  housingLevy: number;
  taxable: number;
  paye: number;
  /** All four together. */
  total: number;
  employer: { nssf: number; housingLevy: number; nita: number; total: number };
}

/** `gross` is basic pay with every cash allowance, for a whole month. */
export function lawDeductions(gross: number): LawDeductions {
  const g = Number.isFinite(gross) && gross > 0 ? gross : 0;
  const nssf = r2(Math.min(g, NSSF_LIMITS.upper) * NSSF_LIMITS.rate);
  const sha = g ? r2(Math.max(SHIF.least, g * SHIF.rate)) : 0;
  const housingLevy = r2(g * HOUSING_LEVY);
  // All three come off before the tax is worked out.
  const taxable = Math.max(0, g - nssf - sha - housingLevy);
  let left = taxable;
  let tax = 0;
  for (const [width, rate] of PAYE_BANDS) {
    const part = Math.min(left, width);
    tax += part * rate;
    left -= part;
    if (left <= 0) break;
  }
  const paye = r2(Math.max(0, tax - PERSONAL_RELIEF));
  const employer = { nssf, housingLevy, nita: g ? NITA : 0 };
  return {
    gross: r2(g),
    nssf,
    sha,
    housingLevy,
    taxable: r2(taxable),
    paye,
    total: r2(nssf + sha + housingLevy + paye),
    employer: {
      ...employer,
      total: r2(employer.nssf + employer.housingLevy + employer.nita),
    },
  };
}

/** PAYE and the levy are kept as the station's own deduction columns. */
export const PAYE_TYPE = { id: "paye", label: "PAYE" };
export const LEVY_TYPE = { id: "housing_levy", label: "Housing Levy" };

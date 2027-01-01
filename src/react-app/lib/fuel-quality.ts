/** Fuel quality tests: the limits, the verdict, and reading a certificate. */
import { normalizeFuelType } from "@/react-app/config/pricing";

export const QUALITY_KEY = "fuel_quality_tests";

export interface QualityTest {
  id: string;
  date: string;
  fuelType: string;
  batchNumber: string;
  supplier: string;
  /** kg/m³. Every other measurement is null when it was not tested. */
  density: number | null;
  /** °C */
  temperature: number | null;
  /** ppm */
  waterContent: number | null;
  /** ppm */
  sulfurContent: number | null;
  color: string;
  /** °C */
  flashPoint: number | null;
  appearance: "clear" | "hazy" | "cloudy";
  passed: boolean;
  testedBy: string;
  notes: string;
  /** What the laboratory's own certificate says. */
  verdict?: "pass" | "fail" | null;
}

export interface QualityLimits {
  densityMin?: number;
  densityMax?: number;
  sulfurMax?: number;
  waterMax?: number;
  flashMin?: number;
}

/**
 * East African Standards EAS 158 (petrol) and EAS 177 (diesel). Petrol has no
 * flash point limit. Kenya's normal sulphur limit is 10 ppm; 50 ppm is allowed
 * under the waiver of 30 April 2026, extended in November 2026.
 */
const LIMITS: Record<string, QualityLimits> = {
  petrol: { densityMin: 720, densityMax: 775, sulfurMax: 50 },
  diesel: {
    densityMin: 820,
    densityMax: 870,
    sulfurMax: 50,
    waterMax: 200,
    flashMin: 55,
  },
};

/** Null when FuelPro has no published limits for this fuel. */
export function qualityLimits(fuel: string): QualityLimits | null {
  const type = normalizeFuelType(fuel);
  if (type === "vpower") return LIMITS.petrol;
  if (type === "premium_diesel") return LIMITS.diesel;
  return (type && LIMITS[type]) || null;
}

const measured = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v !== 0 ? v : null;

/**
 * Older records saved "not tested" as 0, and failed petrol for its flash
 * point, so the verdict is worked out again whenever a test is shown.
 */
export function judgeTest(
  t: Partial<QualityTest>,
  /** The fuel's full name, when `fuelType` is only the station's own code. */
  fuelName?: string,
): { passed: boolean; problems: string[] } {
  const limits =
    qualityLimits(t.fuelType || "") ?? qualityLimits(fuelName || "") ?? {};
  const problems: string[] = [];
  const density = measured(t.density);
  const sulphur = measured(t.sulfurContent);
  const water = measured(t.waterContent);
  const flash = measured(t.flashPoint);
  if (density && limits.densityMin && density < limits.densityMin)
    problems.push(`Density ${density} is below ${limits.densityMin}`);
  if (density && limits.densityMax && density > limits.densityMax)
    problems.push(`Density ${density} is above ${limits.densityMax}`);
  if (sulphur && limits.sulfurMax && sulphur > limits.sulfurMax)
    problems.push(`Sulphur ${sulphur} ppm is above ${limits.sulfurMax}`);
  if (water && limits.waterMax && water > limits.waterMax)
    problems.push(`Water ${water} ppm is above ${limits.waterMax}`);
  if (flash !== null && limits.flashMin && flash < limits.flashMin)
    problems.push(`Flash point ${flash} °C is below ${limits.flashMin}`);
  if (t.appearance && t.appearance !== "clear")
    problems.push(`The fuel looks ${t.appearance}`);
  if (t.verdict === "fail") problems.push("The certificate says it failed");
  return { passed: problems.length === 0, problems };
}

export type QualityDraft = Omit<QualityTest, "id" | "passed"> & {
  /** Form fields the reader was not sure about. */
  check: string[];
};

interface Measure {
  value?: unknown;
  unit?: unknown;
}
const num = (v: unknown): number | null => {
  const n =
    typeof v === "string"
      ? Number(v.replace(/[,<>≤≥~\s]/g, "") || NaN)
      : Number(v ?? NaN);
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const round = (n: number) => Number(n.toFixed(2));

export function toDensity(m: Measure | null | undefined): number | null {
  const v = num(m?.value);
  if (v === null || v <= 0) return null;
  // 0.745 kg/L, g/cm³ or a bare relative density is 745 kg/m³.
  const n = v < 2 ? v * 1000 : v;
  return n >= 500 && n <= 1100 ? round(n) : null;
}

export function toPpm(m: Measure | null | undefined): number | null {
  const v = num(m?.value);
  if (v === null || v < 0) return null;
  return round(/%|percent/i.test(text(m?.unit)) ? v * 10_000 : v);
}

export function toCelsius(m: Measure | null | undefined): number | null {
  const v = num(m?.value);
  if (v === null) return null;
  return round(/f/i.test(text(m?.unit)) ? ((v - 32) * 5) / 9 : v);
}

function toAppearance(v: string): QualityTest["appearance"] {
  if (/cloud|turbid|dirty|sediment|murky/i.test(v)) return "cloudy";
  // "Free from haze" is a clear sample.
  if (/haz/i.test(v.replace(/(free (from|of)|no) haz\w*/i, ""))) return "hazy";
  return "clear";
}

function toDate(v: string): string {
  const pad = (n: string) => n.padStart(2, "0");
  let y = "";
  let m = "";
  let d = "";
  const iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const dmy = v.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (iso) [, y, m, d] = iso;
  else if (dmy) [, d, m, y] = dmy;
  else return "";
  const out = `${y}-${pad(m)}-${pad(d)}`;
  const day = new Date(`${out}T00:00:00Z`);
  return Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== out
    ? ""
    : out;
}

const FORM_FIELD: Record<string, string> = {
  date: "date",
  fuel: "fuelType",
  batch: "batchNumber",
  supplier: "supplier",
  tested_by: "testedBy",
  density: "density",
  temperature: "temperature",
  water: "waterContent",
  sulphur: "sulfurContent",
  flash_point: "flashPoint",
  colour: "color",
  appearance: "appearance",
};

/** The reader's JSON as form values, in this app's units. Trusts no shape. */
export function normalizeCertificate(raw: unknown): QualityDraft[] {
  const samples = (raw as { samples?: unknown })?.samples;
  if (!Array.isArray(samples)) return [];
  return samples.flatMap((s): QualityDraft[] => {
    if (!s || typeof s !== "object") return [];
    const r = s as Record<string, unknown>;
    const m = (k: string) => r[k] as Measure | null;
    const verdict = text(r.verdict).toLowerCase();
    const draft: QualityDraft = {
      date: toDate(text(r.date)),
      fuelType: text(r.fuel),
      batchNumber: text(r.batch),
      supplier: text(r.supplier),
      density: toDensity(m("density")),
      temperature: toCelsius(m("temperature")),
      waterContent: toPpm(m("water")),
      sulfurContent: toPpm(m("sulphur")),
      color: text(r.colour),
      flashPoint: toCelsius(m("flash_point")),
      appearance: toAppearance(text(r.appearance)),
      testedBy: text(r.tested_by),
      notes: "",
      verdict: /^(pass|fail)$/.test(verdict)
        ? (verdict as "pass" | "fail")
        : null,
      check: (Array.isArray(r.uncertain) ? r.uncertain : [])
        .map((f) => FORM_FIELD[String(f)])
        .filter(Boolean),
    };
    // A density that is not a fuel's was misread: leave it for the person.
    if (num(m("density")?.value) !== null && draft.density === null)
      draft.check.push("density");
    const found =
      draft.density ??
      draft.sulfurContent ??
      draft.waterContent ??
      draft.flashPoint ??
      (draft.batchNumber || draft.fuelType || null);
    return found === null ? [] : [draft];
  });
}

/**
 * Plain text of a printed certificate, used when no AI reader is available.
 * Takes the result of a line, not its limits or its test method.
 */
export function parseCertificateText(raw: string): QualityDraft[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const after = (label: RegExp): string => {
    for (const l of lines) {
      const m = l.match(label);
      const value = m && l.slice((m.index ?? 0) + m[0].length);
      if (value?.trim()) return value.replace(/^[\s:.#-]+/, "").trim();
    }
    return "";
  };
  const reading = (label: RegExp): { m: Measure | null; sure: boolean } => {
    const line = lines.find((l) => label.test(l) && /\d/.test(l));
    if (!line) return { m: null, sure: true };
    const unit =
      line.match(/kg\/m|g\/c|kg\/l|mg\/kg|ppm|%|°\s?[CF]\b/i)?.[0] ?? "";
    const rest = line
      .replace(label, " ")
      .replace(
        /\b(ASTM|ISO|IP|EN|KS|EAS|IEC)\b[\s-]*[A-Z]?\s?\d[\w./-]*/gi,
        " ",
      )
      .replace(/(@|\bat)\s*(15|20)\s*°?\s*C?\b/gi, " ")
      .replace(/kg\/m\s?[3³]|g\/cm\s?[3³]/gi, " ")
      .replace(/\d[\d.,]*\s*(-|–|to)\s*\d[\d.,]*/gi, " ");
    // "200 max 82": nothing says which one is the result. Never guess it.
    if (/\d\s*(min|max)(imum)?\.?\s*:?\s*\d/i.test(rest))
      return { m: null, sure: false };
    const results = rest
      .replace(/\b(min|max)(imum)?\.?\s*:?\s*\d[\d.,]*/gi, " ")
      .replace(/\d[\d.,]*\s*(min|max)(imum)?\b/gi, " ");
    const values = [...results.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)].map(
      (x) => x[0],
    );
    return {
      m: values.length ? { value: values[0], unit } : null,
      sure: values.length === 1,
    };
  };
  const density = reading(/density[^0-9]*?(?=\d|@|at\b|$)/i);
  const sulphur = reading(/sul(ph|f)ur( content)?/i);
  const water = reading(/water( content)?/i);
  const flash = reading(/flash ?point/i);
  const temperature = reading(/(sample|observed|test) temp(erature)?/i);
  const all = lines.join(" ");
  const fuel = after(/\b(product|grade|fuel( type)?|sample of)\b\s*[:-]/i);
  const uncertain = Object.entries({
    density,
    sulphur,
    water,
    flash_point: flash,
    temperature,
  })
    .filter(([, r]) => !r.sure)
    .map(([k]) => k);
  return normalizeCertificate({
    samples: [
      {
        date: after(/\bdate\b[^:\d]*[:.]?/i).slice(0, 10),
        fuel,
        batch: after(
          /\b(batch|tank|sample|certificate)\s*(no|number|id)?\b\.?\s*[:#]/i,
        ),
        supplier: after(/\b(supplier|supplied by|client|customer)\b\s*[:-]/i),
        tested_by: after(/\b(tested by|analyst|laboratory)\b\s*[:-]/i),
        density: density.m,
        temperature: temperature.m,
        water: water.m,
        sulphur: sulphur.m,
        flash_point: flash.m,
        colour: after(/\bcolou?r\b\s*[:-]/i),
        appearance: after(/\bappearance\b\s*[:-]?/i),
        verdict: /does not (meet|conform|comply)|\bfailed?\b/i.test(all)
          ? "fail"
          : /\b(passe[sd]|conforms|complies|meets)\b/i.test(all)
            ? "pass"
            : null,
        uncertain,
      },
    ],
  });
}

export interface CertificateReading {
  drafts: QualityDraft[];
  /** True when the phone read it by itself, which is less accurate. */
  onDevice: boolean;
  /** Why the AI reader did not do it. */
  reason: string;
}

export async function readCertificate(file: File): Promise<CertificateReading> {
  let reason = "";
  try {
    const { readQualityDocument } =
      await import("@/react-app/lib/gemini-vision-ocr");
    const drafts = normalizeCertificate(await readQualityDocument(file));
    if (drafts.length) return { drafts, onDevice: false, reason };
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  const ocr = await import("@/react-app/lib/ocr-service");
  const isPdf =
    file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  let plain = isPdf ? await ocr.extractPdfLines(file).catch(() => "") : "";
  if (plain.trim().length < 20)
    plain = isPdf
      ? await ocr.ocrPdf(file, { maxPages: 3 })
      : await ocr.ocrImage(file);
  return { drafts: parseCertificateText(plain), onDevice: true, reason };
}

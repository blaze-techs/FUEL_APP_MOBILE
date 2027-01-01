/**
 * Reads an uploaded or photographed agreement into the fields of Agreements.
 *
 * The online reader sees the whole paper. When it does not answer, the words
 * are searched here for the title, the parties, the dates, the amount and the
 * notice. What was not found stays empty and is named, never filled in.
 */
import {
  AGREEMENT_KINDS,
  type Agreement,
  type AgreementKind,
  type AgreementParty,
} from "@/react-app/lib/agreements-service";
import { sameCustomer } from "@/react-app/lib/customer-records";

export type ReadAgreement = Partial<Agreement>;
export interface AgreementReading {
  found: ReadAgreement;
  /** Labels of what the paper does not say. */
  missing: string[];
  /** Fields to look at again. */
  check: string[];
  /** Read on this device, without the online reader. */
  onDevice: boolean;
  /** The reader says that it is not an agreement. */
  other: boolean;
}

const text = (v: unknown) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
const number = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : Number(String(v ?? "").replace(/[, ]/g, ""));
  return v !== null &&
    v !== "" &&
    v !== undefined &&
    Number.isFinite(n) &&
    n > 0
    ? n
    : null;
};
const isoDay = (v: unknown): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(v));
  if (!m) return "";
  const d = new Date(`${m[0]}T12:00:00`);
  return !Number.isNaN(d.getTime()) && d.getDate() === Number(m[3]) ? m[0] : "";
};
/** The last day of a term that starts on a day. */
export function endOfTerm(start: string, months: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  const end = new Date(y, m - 1 + months, Math.min(d, last), 12);
  end.setDate(end.getDate() - 1);
  return `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
}

const LABELS: Array<[keyof Agreement, string]> = [
  ["title", "title"],
  ["clientName", "other party"],
  ["startDate", "first day"],
  ["endDate", "last day"],
  ["value", "amount"],
  ["noticeDays", "notice"],
];
const missingIn = (a: ReadAgreement) =>
  LABELS.filter(
    ([k]) => a[k] === undefined || a[k] === null || a[k] === "",
  ).map(([, l]) => l);

/** Puts the other side first: the station itself is not "the client". */
function sides(parties: AgreementParty[], own: string[]) {
  const others = parties.filter(
    (p) => !own.some((o) => o && sameCustomer(o, p.name)),
  );
  return others[0] ?? parties[0];
}

/** From what the online reader returned. */
export function fromReader(raw: any, own: string[]): AgreementReading {
  const parties: AgreementParty[] = (
    Array.isArray(raw?.parties) ? raw.parties : []
  )
    .map((p: any) => ({
      name: text(p?.name),
      role: text(p?.role),
      phone: text(p?.phone),
      email: text(p?.email),
      address: text(p?.address),
      idNumber: text(p?.id_number),
    }))
    .filter((p: AgreementParty) => p.name);
  const other = sides(parties, own);
  const start = isoDay(raw?.start_date) || isoDay(raw?.agreement_date);
  const months = number(raw?.term_months);
  let end = isoDay(raw?.end_date);
  const check: string[] = (
    Array.isArray(raw?.uncertain) ? raw.uncertain : []
  ).map((u: unknown) => text(u).replace(/_/g, " "));
  if (!end && start && months) {
    end = endOfTerm(start, months);
    check.push(`last day, worked out from ${months} months`);
  }
  if (!isoDay(raw?.start_date) && start)
    check.push("first day, taken from the date of the agreement");
  if (start && end && end < start) {
    check.push("the last day is before the first");
    end = "";
  }
  const kind = AGREEMENT_KINDS[raw?.kind as AgreementKind]
    ? (raw.kind as AgreementKind)
    : "other";
  const signedBy = (Array.isArray(raw?.signed_by) ? raw.signed_by : [])
    .map(text)
    .filter(Boolean);
  const points = (Array.isArray(raw?.key_points) ? raw.key_points : [])
    .map(text)
    .filter(Boolean)
    .slice(0, 8);
  const found: ReadAgreement = {
    title: text(raw?.title),
    kind,
    reference: text(raw?.reference),
    parties,
    clientName: other?.name || "",
    clientEmail: other?.email || "",
    clientPhone: other?.phone || "",
    startDate: start || null,
    endDate: end || null,
    value: number(raw?.value),
    currency: text(raw?.currency),
    valuePer: ["once", "month", "quarter", "year", "litre"].includes(
      raw?.value_per,
    )
      ? raw.value_per
      : "once",
    paymentTerms: text(raw?.payment_terms),
    noticeDays: number(raw?.notice_days),
    renews: raw?.renews_by_itself === true,
    terms: points.join("\n"),
    ...(raw?.signed === true && {
      status: "signed" as const,
      signerName: signedBy.join(", ") || null,
      signedAt: isoDay(raw?.signed_date) || isoDay(raw?.agreement_date) || null,
    }),
  };
  return {
    found,
    missing: missingIn(found),
    check,
    onDevice: false,
    other: raw?.is_agreement === false,
  };
}

const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const DATE = `(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:day\\s+of\\s+)?(${MONTHS})\\.?,?\\s+(\\d{4})|(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4})|(\\d{4})-(\\d{2})-(\\d{2})`;
function dayOf(m: RegExpExecArray, at: number): string {
  const p = (n: unknown) => String(n).padStart(2, "0");
  if (m[at]) {
    const i = MONTHS.split("|").findIndex((x) => x === m[at + 1].toLowerCase());
    const names = [
      "jan",
      "feb",
      "mar",
      "apr",
      "may",
      "jun",
      "jul",
      "aug",
      "sep",
      "oct",
      "nov",
      "dec",
    ];
    const month =
      i < 12 ? i + 1 : names.indexOf(m[at + 1].toLowerCase().slice(0, 3)) + 1;
    return isoDay(`${m[at + 2]}-${p(month)}-${p(m[at])}`);
  }
  if (m[at + 3]) return isoDay(`${m[at + 5]}-${p(m[at + 4])}-${p(m[at + 3])}`);
  return isoDay(`${m[at + 6]}-${m[at + 7]}-${m[at + 8]}`);
}
const KIND_WORDS: Array<[RegExp, AgreementKind]> = [
  [/\b(lease|tenancy|landlord|lessor|rent)\b/i, "lease"],
  [/\b(employment|employee|employer)\b/i, "employment"],
  [/\b(loan|borrower|lender)\b/i, "loan"],
  [/\b(insurance|policy|insured|premium)\b/i, "insurance"],
  [/\b(credit facility|on credit|credit limit)\b/i, "credit"],
  [/\b(supply|supplier|purchase)\b/i, "supply"],
  [/\b(partnership|partners|joint venture)\b/i, "partnership"],
  [/\b(service|consultan|maintenance|contractor)\b/i, "service"],
];
const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fourteen: 14,
  thirty: 30,
  sixty: 60,
  ninety: 90,
};
const count = (s: string) =>
  Number(/\((\d+)\)/.exec(s)?.[1] || /\d+/.exec(s)?.[0]) ||
  WORD_NUMBERS[s.toLowerCase().trim().split(/\s+/)[0]] ||
  0;

/** From the words of the paper alone. */
export function fromWords(raw: string, own: string[]): AgreementReading {
  const flat = raw.replace(/\s+/g, " ");
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const title =
    lines
      .slice(0, 15)
      .find(
        (l) =>
          l.length < 90 &&
          /\b(agreement|contract|lease|memorandum|policy|deed)\b/i.test(l),
      ) || "";
  const parties: AgreementParty[] = [];
  const clean = (s: string) =>
    s
      .replace(/\(.*$/, "")
      .replace(/\b(of|a company|whose|having|holder|limited liability).*$/i, "")
      .replace(/^(the\s+)?(party\s+)?/i, "")
      .replace(/[,;.:\s]+$/, "")
      .trim();
  const between =
    /\bbetween\b[:\s]+(.{3,160}?)\s+\band\b\s+(.{3,160}?)(?:[;.(]|\bwhere|\bhereinafter|$)/i.exec(
      flat,
    );
  if (between)
    for (const name of [clean(between[1]), clean(between[2])])
      if (name) parties.push({ name });
  const other = sides(parties, own);
  const dateAfter = (words: string) => {
    const m = new RegExp(`(?:${words})[^.;]{0,40}?(?:${DATE})`, "i").exec(flat);
    return m ? dayOf(m, 1) : "";
  };
  const check: string[] = [];
  let start = dateAfter(
    "commenc\\w*|effective|starting|starts?|with effect from|from",
  );
  if (!start) {
    start = dateAfter("made|dated|entered into");
    if (start) check.push("first day, taken from the date of the agreement");
  }
  let end = dateAfter("expir\\w*|ending|ends?|until|terminat\\w* on|up to");
  const term =
    /\b(?:period|term|duration)\s+of\s+([\w\s()-]{1,25}?)\s*(year|month)s?\b/i.exec(
      flat,
    );
  if (!end && start && term) {
    const months = count(term[1]) * (/year/i.test(term[2]) ? 12 : 1);
    if (months) {
      end = endOfTerm(start, months);
      check.push(`last day, worked out from ${months} months`);
    }
  }
  if (start && end && end <= start) end = "";
  const money =
    /(?:\b(KES|KSHS?|USD|UGX|TZS)\b\.?|(\$))\s*([\d,]+(?:\.\d{1,2})?)(?:\/[-=])?(.{0,40})/i.exec(
      flat,
    );
  const per = money?.[4] || "";
  const notice =
    /([\w\s()]{1,25}?)\s*(day|month|week)s?['’]?\s+(?:written\s+)?notice/i.exec(
      flat,
    );
  const found: ReadAgreement = {
    title,
    kind:
      KIND_WORDS.find(([re]) => re.test(title || flat.slice(0, 600)))?.[1] ??
      "other",
    parties,
    clientName: other?.name || "",
    clientEmail: /[\w.+-]+@[\w-]+\.[\w.-]+\w/.exec(flat)?.[0] || "",
    clientPhone:
      /(?:\+254|\b0)[17]\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/.exec(flat)?.[0] || "",
    startDate: start || null,
    endDate: end || null,
    value: number(money?.[3]),
    currency: money
      ? money[2]
        ? "USD"
        : money[1].toUpperCase().replace(/^KSHS?$/, "KES")
      : "",
    valuePer: /month/i.test(per)
      ? "month"
      : /quarter/i.test(per)
        ? "quarter"
        : /year|annum|annual/i.test(per)
          ? "year"
          : /lit(re|er)/i.test(per)
            ? "litre"
            : "once",
    noticeDays: notice
      ? count(notice[1]) *
          (/month/i.test(notice[2]) ? 30 : /week/i.test(notice[2]) ? 7 : 1) ||
        null
      : null,
    renews: /\brenew(?:s|ed)?\s+automatically|automatically\s+renew/i.test(
      flat,
    ),
  };
  if (found.clientEmail || found.clientPhone)
    check.push("whose email and phone it is");
  return {
    found,
    missing: missingIn(found),
    check,
    onDevice: true,
    other: !/\b(agreement|contract|lease|hereby|parties|policy|deed)\b/i.test(
      flat,
    ),
  };
}

/** Several photos of one paper become one PDF, a page each. */
export async function pagesToPdf(files: File[]): Promise<File> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const [w, h] = [
    pdf.internal.pageSize.getWidth(),
    pdf.internal.pageSize.getHeight(),
  ];
  for (const [i, f] of files.entries()) {
    const img = await createImageBitmap(f, { imageOrientation: "from-image" });
    // About 150 dots to the inch on A4: small print can still be read.
    const scale = Math.min(1, 1750 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
    const fit = Math.min(w / canvas.width, h / canvas.height);
    if (i) pdf.addPage();
    pdf.addImage(
      canvas.toDataURL("image/jpeg", 0.8),
      "JPEG",
      (w - canvas.width * fit) / 2,
      0,
      canvas.width * fit,
      canvas.height * fit,
    );
  }
  return new File([pdf.output("blob")], "agreement.pdf", {
    type: "application/pdf",
  });
}

/** Reads the file with whatever answers. Saves nothing. */
export async function readAgreement(
  file: File,
  own: string[],
): Promise<AgreementReading> {
  const { isPdf, isPicture, printedText, textOfFile } =
    await import("@/react-app/lib/file-text");
  const words = await printedText(file).catch(() => "");
  const printed = words.replace(/\s/g, "").length > 300;
  try {
    const { readAgreementDocument } =
      await import("@/react-app/lib/gemini-vision-ocr");
    // The words of a printed file are all there is to it, and much smaller.
    // But only the picture of a PDF shows whether it is signed.
    const send =
      isPicture(file) || (isPdf(file) && file.size < 4_000_000)
        ? file
        : new File([words], "agreement.txt", { type: "text/plain" });
    if (send !== file && !printed) throw new Error("nothing to send");
    return fromReader(await readAgreementDocument(send), own);
  } catch {
    return fromWords(printed ? words : await textOfFile(file), own);
  }
}

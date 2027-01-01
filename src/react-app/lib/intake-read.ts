/** Reads one uploaded file with whatever suits it best. Saves nothing. */
import { docKind } from "@/react-app/lib/compliance-doc-parser";
import {
  businessIn,
  fromAi,
  fromCertificates,
  fromTable,
  fromText,
  looksLikeCertificate,
  looksLikeStatement,
  missingIn,
  tidyItem,
  toDay,
  toNumber,
  toTime,
  type About,
  type IntakeItem,
  type IntakeKind,
} from "@/react-app/lib/document-intake";
import { categoryOfText } from "@/react-app/lib/document-filing";
import {
  isPdf,
  isPicture,
  isSheet,
  isWord,
  printedText,
  sheetRows,
  textOfFile,
} from "@/react-app/lib/file-text";
import { splitBatch, type SplitResult } from "@/react-app/lib/shift-batch";

/** What the screen a file was chosen on already reads by itself. */
export type Handled = IntakeKind | "shift";

export interface Intake {
  items: IntakeItem[];
  shifts: SplitResult | null;
  /** A handwritten shift page: Close Shift reads those, with the photo. */
  notebook: boolean;
  /** Read on this device because no AI reader answered. */
  onDevice: boolean;
  reason: string;
  /** What the document is, for filing it. */
  about: About | null;
  /** Its words, as far as they were read. */
  text: string;
  statement: boolean;
  certificate: boolean;
  /** What the person should know about the reading. */
  remark?: string;
}

const hasShifts = (s: SplitResult | null) =>
  !!s && (s.reports.length > 0 || s.months.length > 0);

/** Files that can hold records. Videos, music and archives cannot. */
const readable = (f: File) =>
  isPicture(f) ||
  isPdf(f) ||
  isSheet(f) ||
  /\.(docx|txt)$/i.test(f.name) ||
  f.type === "text/plain";
/** A scanned folder is big. Its pages are sent small, a few at a time. */
const MOST = (f: File) => (isPdf(f) ? 120_000_000 : 40_000_000);

/** Why a file cannot be read, in words, or nothing. */
export function whyNot(f: File): string | null {
  if (!f.size) return "This file is empty.";
  if (!readable(f))
    return "Records can be read from PDFs, photos, Excel, CSV, Word and text files, not from this kind.";
  if (f.size > MOST(f))
    return `This file is ${Math.round(f.size / 1e6)} MB. Up to ${MOST(f) / 1e6} MB can be read: split it first.`;
  return null;
}
export const canRead = (f: File) => whyNot(f) === null;

async function employeesIn(file: File): Promise<IntakeItem[]> {
  const { parseEmployeeWorkbook, readWorkbookFile } =
    await import("@/react-app/lib/payroll-import");
  const { employees, mappedColumns } = parseEmployeeWorkbook(
    await readWorkbookFile(file),
  );
  // A name list alone can be anything; staff lists have pay or staff numbers.
  if (
    !/basicSalary|employeeId|nssf|sha/i.test(Object.keys(mappedColumns).join())
  )
    return [];
  return employees.map((e, i) => ({
    id: `emp_${Date.now()}_${i}`,
    kind: "employee" as const,
    fields: {
      name: `${e.first_name} ${e.last_name}`.trim(),
      role: e.role || "",
      phone: String((e as { phone?: string }).phone || ""),
      salary: toNumber(e.basic_salary),
      employeeId: e.employee_id || "",
    },
    check: [],
    // Everything else the sheet says about them goes along to Payroll.
    extra: { employee: e },
  }));
}

async function statementIn(file: File, today: string): Promise<IntakeItem[]> {
  const { geminiExtractMpesaStatement } =
    await import("@/react-app/lib/gemini-vision-ocr");
  const { transactions } = await geminiExtractMpesaStatement(file);
  return (transactions || [])
    .filter((t) => t.includeAsInflow && t.receipt && Number(t.paidIn) > 0)
    .map((t, i) =>
      tidyItem(
        {
          id: `pay_${Date.now()}_${i}`,
          kind: "payment",
          fields: {
            date: toDay(t.date),
            time: toTime(t.time),
            receipt: t.receipt!,
            amount: toNumber(t.paidIn),
            payer: "",
            details: t.details || "",
          },
          check: t.confidence === "low" ? ["receipt", "amount"] : [],
        },
        today,
      ),
    );
}

// The Document Center files an upload while the reader looks for records in
// it. Both need the same reading, and it is paid for once.
const readings = new WeakMap<File, Promise<Intake>>();
export function readDocument(
  file: File,
  opts: {
    today: string;
    handled?: Handled[];
    /** Says how far it is, for a long file. */
    onStep?: (text: string) => void;
  },
): Promise<Intake> {
  if (opts.handled?.length) return read(file, opts);
  let r = readings.get(file);
  if (!r) {
    r = read(file, opts);
    readings.set(file, r);
    // Worth another try later, when it was the connection.
    void r.then(
      (x) => x.onDevice && readings.delete(file),
      () => readings.delete(file),
    );
  }
  return r;
}

/** Pictures of pages in one request, and how many are tried on the device. */
const PAGES_AT_ONCE = 6;
const ON_DEVICE_PAGES = 12;
/** What the server takes in one request, with room to spare. */
const ONE_REQUEST = 3_200_000;

/** The same paper found twice, by two readers or on two pages, is one. */
export function withoutTwins(items: IntakeItem[]): IntakeItem[] {
  const out: IntakeItem[] = [];
  const key = (i: IntakeItem) =>
    i.kind === "permit"
      ? `permit|${docKind(i.fields.name, i.extra?.permitType as string)}|${i.fields.expires || ""}`
      : i.kind === "business"
        ? "business"
        : i.kind === "agreement"
          ? `agreement|${(i.fields.reference || i.fields.title).toLowerCase().replace(/[^a-z0-9]/g, "")}`
          : "";
  const seen = new Map<string, IntakeItem>();
  for (const i of items) {
    const k = key(i);
    const had = k && seen.get(k);
    if (!had) {
      if (k) seen.set(k, i);
      out.push(i);
      continue;
    }
    // Together they know more.
    for (const [f, v] of Object.entries(i.fields))
      if (!had.fields[f] && v) had.fields[f] = v;
  }
  return out;
}

/** A PDF with scanned pages or many papers. Null when it is an ordinary one. */
async function readBundle(
  file: File,
  today: string,
  say: (text: string) => void = () => {},
): Promise<Partial<Intake> | null> {
  const { inGroups, openBundle, smallPdf } =
    await import("@/react-app/lib/bundle-pdf");
  const b = await openBundle(file);
  try {
    const scans = b.pages.filter((p) => p.scan).map((p) => p.n);
    const printed = b.pages.filter((p) => !p.scan);
    // A short scan goes as it is, and a printed report has its own readers.
    if (!scans.length || (b.pages.length <= 3 && file.size <= ONE_REQUEST))
      return null;
    const items: IntakeItem[] = [];
    for (const p of printed)
      for (const i of fromText(p.text, today))
        items.push({ ...i, extra: { ...i.extra, page: p.n } });

    const ai = await import("@/react-app/lib/gemini-vision-ocr");
    const jobs: Array<{ pages: number[]; file: () => Promise<File> }> =
      inGroups(scans, PAGES_AT_ONCE).map((pages) => ({
        pages,
        file: () => smallPdf(b, pages, `${file.name} ${pages[0]}.pdf`),
      }));
    if (printed.length)
      jobs.unshift({
        pages: [],
        file: async () =>
          new File(
            [
              printed
                .map((p) => `PAGE ${p.n}\n${p.text}`)
                .join("\n\n")
                .slice(0, 300_000),
            ],
            `${file.name}.txt`,
            { type: "text/plain" },
          ),
      });
    let done = 0;
    let about: About | null = null;
    const unread: number[] = [];
    let reason = "";
    const total = scans.length + printed.length;
    const work = async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const { pages } = j;
        try {
          // After one clear refusal the others would only wait for theirs.
          if (reason && unread.length >= PAGES_AT_ONCE * 2)
            throw new Error(reason);
          const r = fromAi(await ai.readAnyDocument(await j.file()), today);
          for (const i of r.items) {
            const at = Number(i.extra?.page) || 0;
            items.push({
              ...i,
              extra: {
                ...i.extra,
                page: pages.length ? (pages[at - 1] ?? pages[0]) : at,
              },
            });
          }
          about ??= r.about;
        } catch (e) {
          reason = e instanceof Error ? e.message : String(e);
          unread.push(...pages);
        }
        done += pages.length || printed.length;
        say(`page ${done} of ${total}`);
      }
    };
    say(`page 0 of ${total}`);
    await Promise.all([work(), work(), work()]);

    // Without the AI reader: the first pages on this device.
    const words = printed.map((p) => p.text);
    unread.sort((a, c) => a - c);
    const here = unread.slice(0, ON_DEVICE_PAGES);
    if (here.length) {
      const { localOcrImage } = await import("@/react-app/lib/ocr-service");
      for (const [k, n] of here.entries()) {
        say(`page ${k + 1} of ${here.length} on this device`);
        const t = await b
          .picture(n, 2200, 0.85)
          .then((p) => localOcrImage(p))
          .catch(() => "");
        words.push(t);
        for (const i of fromText(t, today))
          items.push({
            ...i,
            // Read from a picture on the phone: every figure needs a look.
            check: Object.keys(i.fields).filter((f) => i.fields[f]),
            extra: { ...i.extra, page: n },
          });
      }
    }
    if (!items.some((i) => i.kind === "business")) {
      const own = businessIn(words, today);
      if (own) items.push(own);
    }
    const left = unread.slice(ON_DEVICE_PAGES);
    const list = withoutTwins(items);
    return {
      items: list,
      text: words.join("\n"),
      onDevice: here.length > 0,
      reason,
      about:
        list.filter((i) => i.kind === "permit").length > 1
          ? {
              type: "permit",
              title: file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "),
              party: "",
              date: "",
              words: [],
            }
          : about,
      remark:
        [
          `${total} pages were looked at.`,
          b.skipped.length
            ? `${b.skipped.length} sheets that only stand in between were left out.`
            : "",
          left.length
            ? `${left.length} scanned pages were not read, because the AI reader did not answer. Try again later for those.`
            : "",
          b.tooMany ? `The last ${b.tooMany} pages were too many to read.` : "",
        ]
          .filter(Boolean)
          .join(" ") || undefined,
    };
  } finally {
    b.close();
  }
}

async function read(
  file: File,
  opts: {
    today: string;
    handled?: Handled[];
    onStep?: (text: string) => void;
  },
): Promise<Intake> {
  const { today } = opts;
  const handled = new Set(opts.handled ?? []);
  const out: Intake = {
    items: [],
    shifts: null,
    notebook: false,
    onDevice: false,
    reason: "",
    about: null,
    text: "",
    statement: false,
    certificate: false,
  };
  const finish = (): Intake => ({
    ...out,
    items: out.items.filter((i) => !handled.has(i.kind)),
    shifts: handled.has("shift") || !hasShifts(out.shifts) ? null : out.shifts,
    notebook: out.notebook && !handled.has("shift"),
  });

  if (isPdf(file)) {
    const bundle = await readBundle(file, today, opts.onStep).catch(() => null);
    if (bundle) {
      Object.assign(out, bundle);
      return finish();
    }
  }

  const text = await printedText(file).catch(() => "");
  const printed = text.trim().length > 20 && /\d/.test(text);
  out.text = text;
  if (printed) out.shifts = splitBatch(text, file.name);
  // What can be read exactly needs no AI. A PDF or Word file can hold more.
  if (hasShifts(out.shifts) && !isPdf(file) && !isWord(file)) return finish();
  if (isSheet(file)) {
    for (const rows of await sheetRows(file))
      out.items.push(...fromTable(rows, today));
    if (!out.items.length)
      out.items.push(...(await employeesIn(file).catch(() => [])));
    if (out.items.length) return finish();
  }
  if (printed && looksLikeStatement(text)) {
    out.statement = true;
    out.items = fromText(text, today);
    if (out.items.length) return finish();
  }

  // Printed and complete: nothing is left for the AI reader to find out.
  if (printed && !hasShifts(out.shifts)) {
    const items = fromText(text, today);
    if (
      items.length &&
      categoryOfText(text, file.name) !== "General" &&
      items.every((i) => !missingIn(i).length && !i.check.length)
    ) {
      out.items = items;
      return finish();
    }
  }

  const ai = await import("@/react-app/lib/gemini-vision-ocr");
  try {
    // The words of a PDF are sent instead of the PDF: a hundredth of the size.
    const words = isPdf(file) && text.trim().length > 600;
    const sent =
      isPicture(file) || (isPdf(file) && !words)
        ? file
        : new File([text.slice(0, 400_000)], `${file.name}.txt`, {
            type: "text/plain",
          });
    const read = fromAi(await ai.readAnyDocument(sent), today);
    out.items = read.items;
    out.notebook = read.notebook;
    out.about = read.about;
    out.statement = read.statement;
    out.certificate = read.certificate;
    if (read.certificate && !handled.has("quality")) {
      const { readCertificate } = await import("@/react-app/lib/fuel-quality");
      out.items.push(
        ...fromCertificates((await readCertificate(file)).drafts, today),
      );
    }
    if (read.statement && !handled.has("payment"))
      out.items.push(...(await statementIn(file, today)));
    if (
      read.shiftReport &&
      !hasShifts(out.shifts) &&
      !read.notebook &&
      !handled.has("shift")
    ) {
      // A screenshot of a report: its words, then the report reader.
      const words = printed
        ? text
        : await ai.readWords(file).catch(() => textOfFile(file));
      out.shifts = splitBatch(words, file.name);
      // A page that is no report after all is a page for Close Shift.
      if (!hasShifts(out.shifts)) out.notebook = true;
    }
    return finish();
  } catch (e) {
    out.reason = e instanceof Error ? e.message : String(e);
  }

  if (hasShifts(out.shifts)) return finish();
  out.onDevice = true;
  const words = printed ? text : await textOfFile(file).catch(() => "");
  out.text = words;
  out.shifts = splitBatch(words, file.name);
  if (!hasShifts(out.shifts)) {
    out.items = fromText(words, today);
    // Read from a picture on the phone: every figure needs a look.
    if (!printed)
      out.items = out.items.map((i) => ({
        ...i,
        check: Object.keys(i.fields).filter((k) => i.fields[k]),
      }));
  } else if (looksLikeCertificate(words)) out.items = fromText(words, today);
  return finish();
}

/* ------------------------------------------------------------------ */
/* Asking for it from anywhere                                         */
/* ------------------------------------------------------------------ */

export interface IntakeRequest {
  files: File[];
  handled?: Handled[];
  /** The person asked for this, so say so when nothing was found. */
  asked?: boolean;
  /** The kind they were after, such as "delivery". */
  wanted?: IntakeKind;
}
const EVENT = "fuelpro:intake";

export const requestIntake = (detail: IntakeRequest) =>
  window.dispatchEvent(new CustomEvent(EVENT, { detail }));
export function onIntakeRequest(cb: (r: IntakeRequest) => void): () => void {
  const on = (e: Event) => cb((e as CustomEvent<IntakeRequest>).detail);
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
}

/** Read uploads by themselves? Kept for this device. On unless switched off. */
const AUTO = "fuelpro_read_uploads";
export const readsUploads = (): boolean => {
  try {
    return localStorage.getItem(AUTO) !== "off";
  } catch {
    return true;
  }
};
export const setReadsUploads = (on: boolean) => {
  try {
    localStorage.setItem(AUTO, on ? "on" : "off");
  } catch {
    /* private window */
  }
};

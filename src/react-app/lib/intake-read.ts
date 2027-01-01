/** Reads one uploaded file with whatever suits it best. Saves nothing. */
import {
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
}

const hasShifts = (s: SplitResult | null) =>
  !!s && (s.reports.length > 0 || s.months.length > 0);

/** Files that can hold records. Videos, music and archives cannot. */
export const canRead = (f: File) =>
  f.size > 0 &&
  f.size <= 25_000_000 &&
  (isPicture(f) ||
    isPdf(f) ||
    isSheet(f) ||
    /\.(docx|txt)$/i.test(f.name) ||
    f.type === "text/plain");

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
  opts: { today: string; handled?: Handled[] },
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

async function read(
  file: File,
  opts: { today: string; handled?: Handled[] },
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

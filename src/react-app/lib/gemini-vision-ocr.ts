import { getAccessToken } from "@/react-app/lib/auth-token";
import { type PageReading, type ReadBlock } from "@/react-app/lib/shift-close";

export type GeminiOcrTask =
  | "generic_document"
  | "fuel_sales"
  | "mpesa_statement"
  | "shift_notebook"
  | "fuel_quality"
  | "document_intake"
  | "agreement";

export interface GeminiGenericOcrResult {
  text: string;
  confidence: "high" | "medium" | "low";
  notes: string[];
}

export interface GeminiFuelPump {
  visiblePumpId: string | null;
  fuelType: string | null;
  openingReading: number | null;
  closingReading: number | null;
  openingLitres: number | null;
  closingLitres: number | null;
  writtenSalesAmount: number | null;
  writtenSalesLitres: number | null;
  evidence: string;
  confidence: "high" | "medium" | "low";
}
export interface GeminiFuelTank {
  fuelType: string;
  opening: number | null;
  closing: number | null;
  confidence: "high" | "medium" | "low";
  evidence: string;
}
export interface GeminiFuelResult {
  date: string | null;
  shift: string | null;
  confidence: "high" | "medium" | "low";
  pumps: GeminiFuelPump[];
  expenses: Array<{
    name: string;
    amount: number | null;
    confidence: "high" | "medium" | "low";
    evidence: string;
  }>;
  tanks: GeminiFuelTank[];
  tillAmounts: number[];
  tillAmount: number | null;
  cashAmount: number | null;
  totalSalesWritten: number | null;
  notes: string[];
}
export interface GeminiMpesaTransaction {
  date: string | null;
  time: string | null;
  receipt: string | null;
  details: string;
  paidIn: number | null;
  balance: number | null;
  transactionType: string;
  includeAsInflow: boolean;
  exclusionReason: string | null;
  confidence: "high" | "medium" | "low";
  evidence: string;
}
export interface GeminiMpesaResult {
  statementName: string | null;
  accountOrTill: string | null;
  confidence: "high" | "medium" | "low";
  transactions: GeminiMpesaTransaction[];
  notes: string[];
}

// The AI proxy rejects bodies over ~4.5 MB (6.1 MB base64).
const MAX_UPLOAD_BYTES = 3_800_000;
/**
 * The longest side, in pixels, that a page is sent with. A phone photo is 4000
 * and 3 to 6 MB: on a mobile line the sending took longer than the reading, and
 * the reader scales it down anyway. Handwriting keeps more.
 */
const SIDE: Record<GeminiOcrTask, number> = {
  shift_notebook: 2400,
  fuel_sales: 2400,
  mpesa_statement: 2200,
  generic_document: 2000,
  fuel_quality: 2000,
  document_intake: 1900,
  agreement: 2000,
};

async function readyToSend(file: File, task: GeminiOcrTask): Promise<File> {
  if (
    !file.type.startsWith("image/") ||
    file.size < 350_000 ||
    typeof createImageBitmap !== "function" ||
    typeof document === "undefined"
  )
    return file;
  try {
    const bitmap = await createImageBitmap(file);
    let scale = Math.min(1, SIDE[task] / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 4; attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob: Blob | null = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.86),
      );
      if (blob && blob.size >= file.size) return file;
      if (blob && blob.size <= MAX_UPLOAD_BYTES)
        return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
          type: "image/jpeg",
        });
      scale *= 0.8;
    }
  } catch {
    /* fall through to the original bytes */
  }
  return file;
}

async function fileToBase64(
  original: File,
  task: GeminiOcrTask,
): Promise<{ mimeType: string; data: string }> {
  const source = await readyToSend(original, task);
  const file = source;
  const bytes = new Uint8Array(await source.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(
      ...bytes.subarray(i, Math.min(i + chunk, bytes.length)),
    );
  return {
    mimeType: source.type || file.type || "application/octet-stream",
    data: btoa(binary),
  };
}

function authTokenFromBrowser(): string | null {
  return getAccessToken();
}

/** Readings of this visit, by what is in the file. The same one is not read
 * twice, also when it is chosen again. */
const known = new Map<string, Promise<unknown>>();
async function fingerprint(file: File): Promise<string> {
  try {
    const sum = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(sum), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return "";
  }
}
/** The reader did not answer: do not wait for it again with every file. */
let restUntil = 0;
export const aiIsResting = () => Date.now() < restUntil;
export const forgetReadings = () => {
  known.clear();
  restUntil = 0;
};
/** Asked for again because the first reading was wrong: read it afresh. */
const ALWAYS_FRESH = new Set<GeminiOcrTask>(["shift_notebook", "fuel_sales"]);

async function callGemini<T>(
  file: File,
  task: GeminiOcrTask,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<T> {
  const print = ALWAYS_FRESH.has(task) ? "" : await fingerprint(file);
  const id = print && `${task}:${print}:${JSON.stringify(context ?? null)}`;
  const had = id && known.get(id);
  if (had) return structuredClone(await had) as T;
  const asked = askGemini<T>(file, task, context, accessToken);
  if (id) {
    known.set(id, asked);
    if (known.size > 40) known.delete(known.keys().next().value!);
    asked.catch(() => known.delete(id));
  }
  return structuredClone(await asked);
}

async function askGemini<T>(
  file: File,
  task: GeminiOcrTask,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<T> {
  if (aiIsResting())
    throw new Error("The AI reader did not answer a moment ago.");
  const { mimeType, data } = await fileToBase64(file, task);
  const token = accessToken ?? authTokenFromBrowser();
  const body = JSON.stringify({ mimeType, data, task, context });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const attempt = async (url: string): Promise<T> => {
    const signal =
      typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
        ? AbortSignal.timeout(65_000)
        : undefined;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal,
    });
    const raw = await response.text();
    let payload: any = null;
    try {
      payload = JSON.parse(raw);
    } catch {
      // A static host answering /api/* with its index.html (HTTP 200) is the
      // classic "route not deployed here" failure; say so instead of "{}".
      throw new AiRelayError(
        `The AI service route is not available on this host (HTTP ${response.status}, non-JSON reply).`,
        true,
      );
    }
    if (!response.ok || !payload?.success)
      throw new AiRelayError(
        String(
          payload?.error || `AI request failed (HTTP ${response.status})`,
        ) +
          (payload?.detail ? ` - ${String(payload.detail).slice(0, 160)}` : ""),
        response.status >= 500 ||
          response.status === 404 ||
          response.status === 405,
        response.status,
      );
    return payload.extracted as T;
  };
  // The other site only passes the file on, so it went over the line twice.
  const here = "/api/gemini-ocr";
  const isUpstream =
    typeof location !== "undefined" &&
    location.origin === new URL(DIRECT_AI_ENDPOINT).origin;
  const isSite =
    typeof location !== "undefined" && location.hostname.endsWith(".pages.dev");
  const [one, two] = isSite
    ? [DIRECT_AI_ENDPOINT, here]
    : [here, DIRECT_AI_ENDPOINT];
  const rest = (e: unknown) => {
    const status = e instanceof AiRelayError ? e.status : undefined;
    // Not for a file it refuses: the next one can be fine.
    if (!status || status >= 500) restUntil = Date.now() + 60_000;
  };
  try {
    return await attempt(one);
  } catch (first) {
    const retryable = !(first instanceof AiRelayError) || first.retryDirect;
    // Auth / size / unsupported-type errors will not change on another host.
    if (!retryable) throw first;
    // A reader that took its full time and failed is the same one over there.
    const late = first instanceof AiRelayError && first.status === 502;
    if (isUpstream || late) {
      rest(first);
      throw first;
    }
    try {
      return await attempt(two);
    } catch (second) {
      rest(second);
      throw new Error(
        `${(first as Error).message} | direct retry: ${(second as Error).message}`,
      );
    }
  }
}

const DIRECT_AI_ENDPOINT = "https://fuel-app-mobile.vercel.app/api/gemini-ocr";

class AiRelayError extends Error {
  constructor(
    message: string,
    public retryDirect: boolean,
    public status?: number,
  ) {
    super(message);
  }
}

export async function geminiOcrDocument(
  file: File,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<GeminiGenericOcrResult> {
  return callGemini<GeminiGenericOcrResult>(
    file,
    "generic_document",
    context,
    accessToken,
  );
}
/** Never trust the model to return every array: a missing one used to throw. */
export function normalizeFuelResult(
  r: Partial<GeminiFuelResult>,
): GeminiFuelResult {
  return {
    date: r.date ?? null,
    shift: r.shift ?? null,
    confidence: r.confidence ?? "low",
    pumps: Array.isArray(r.pumps) ? r.pumps : [],
    expenses: Array.isArray(r.expenses) ? r.expenses : [],
    tanks: Array.isArray(r.tanks) ? r.tanks : [],
    tillAmounts: Array.isArray(r.tillAmounts) ? r.tillAmounts : [],
    tillAmount: r.tillAmount ?? null,
    cashAmount: r.cashAmount ?? null,
    totalSalesWritten: r.totalSalesWritten ?? null,
    notes: Array.isArray(r.notes) ? r.notes : [],
  };
}
export async function geminiExtractFuelSales(
  file: File,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<GeminiFuelResult> {
  return normalizeFuelResult(
    await callGemini<GeminiFuelResult>(
      file,
      "fuel_sales",
      context || {},
      accessToken,
    ),
  );
}
export async function geminiExtractMpesaStatement(
  file: File,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<GeminiMpesaResult> {
  return callGemini<GeminiMpesaResult>(
    file,
    "mpesa_statement",
    context,
    accessToken,
  );
}

const asNumber = (v: unknown): number | null => {
  if (typeof v === "string") v = v.replace(/,/g, "").trim();
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const asText = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const asList = (v: unknown): any[] => (Array.isArray(v) ? v : []);

const UNCERTAIN: Record<string, string> = {
  top_money: "topKsh",
  top_litres: "topL",
  bottom_money: "bottomKsh",
  bottom_litres: "bottomL",
  written_sales: "writtenKsh",
  written_litres: "writtenL",
};

/** The model's JSON as numbers this app can use. Never trusts its shape. */
export function normalizeNotebook(raw: any): PageReading {
  const blocks: ReadBlock[] = asList(raw?.nozzles).map((n) => ({
    number: asText(n?.nozzle),
    fuel: asText(n?.fuel),
    topKsh: asNumber(n?.top_money),
    topL: asNumber(n?.top_litres),
    bottomKsh: asNumber(n?.bottom_money),
    bottomL: asNumber(n?.bottom_litres),
    writtenKsh: asNumber(n?.written_sales),
    writtenL: asNumber(n?.written_litres),
    uncertain: asList(n?.uncertain).map(
      (f) => UNCERTAIN[String(f)] ?? "topKsh",
    ),
  }));
  const shift = asText(raw?.shift);
  const cash = asList(raw?.cash_amounts)
    .map(asNumber)
    .filter((x): x is number => x !== null);
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(raw?.date) ? raw.date : null,
    shift: shift ? (/night/i.test(shift) ? "Night" : "Day") : null,
    blocks,
    totalSales: asNumber(raw?.written_total_sales),
    tills: asList(raw?.till_amounts)
      .map(asNumber)
      .filter((x): x is number => x !== null),
    cash: asNumber(raw?.cash) ?? cash[cash.length - 1] ?? null,
    cashBefore: cash.length > 1 ? cash[0] : null,
    less: asNumber(raw?.less),
    expenses: asList(raw?.expenses)
      .filter((e) => asText(e?.name))
      .map((e) => ({
        name: asText(e.name)!,
        amount: asNumber(e.amount),
        quantity: asNumber(e.quantity),
        unitPrice: asNumber(e.unit_price),
      })),
    dips: {
      petrol: asNumber(raw?.dipstick_petrol),
      diesel: asNumber(raw?.dipstick_diesel),
    },
    uncertain: asList(raw?.uncertain_fields).map(String),
  };
}

/** Read one photo of the shift notebook. Reads only; nothing is calculated. */
export async function readShiftNotebook(
  file: File,
  accessToken?: string | null,
): Promise<PageReading> {
  return normalizeNotebook(
    await callGemini<unknown>(file, "shift_notebook", undefined, accessToken),
  );
}
/** Every word of a document, in reading order. */
export async function readWords(file: File): Promise<string> {
  const r = await callGemini<GeminiGenericOcrResult>(file, "generic_document");
  return String(r?.text || "");
}

/** Any document, sorted by where it belongs. See lib/document-intake. */
export async function readAnyDocument(file: File): Promise<unknown> {
  return callGemini<unknown>(file, "document_intake");
}

/** A contract or lease, as the model returned it. See lib/agreement-reader. */
export async function readAgreementDocument(file: File): Promise<unknown> {
  return callGemini<unknown>(file, "agreement");
}

/** A fuel certificate, as the model returned it. See lib/fuel-quality. */
export async function readQualityDocument(file: File): Promise<unknown> {
  return callGemini<unknown>(file, "fuel_quality");
}

export function fuelGeminiResultToSalesText(result: GeminiFuelResult): string {
  const lines: string[] = [];
  if (result.date) lines.push(`Date: ${result.date}`);
  if (result.shift) lines.push(`Shift: ${result.shift}`);
  for (const p of result.pumps) {
    const values = [
      p.openingReading,
      p.openingLitres,
      p.closingReading,
      p.closingLitres,
      p.writtenSalesAmount,
      p.writtenSalesLitres,
    ];
    if (values.every((v) => v === null)) continue;
    lines.push(
      [
        p.visiblePumpId || "Pump",
        p.fuelType || "",
        ...values.map((v) => (v == null ? "" : String(v))),
      ].join(" | "),
    );
  }
  for (const expense of result.expenses || []) {
    if (expense.amount === null || !Number.isFinite(expense.amount)) continue;
    const name = String(expense.name || "Expense")
      .replace(/[\r\n|]/g, " ")
      .trim();
    lines.push(`${name || "Expense"}: ${expense.amount}`);
  }
  for (const tank of result.tanks || []) {
    lines.push(
      `Tank ${tank.fuelType} deepstick opening ${tank.opening ?? ""} closing ${tank.closing ?? ""}`,
    );
  }
  if (result.totalSalesWritten != null)
    lines.push(`Total Sales: ${result.totalSalesWritten}`);
  if (result.tillAmounts?.length)
    lines.push(`Till amounts: ${result.tillAmounts.join(" + ")}`);
  if (result.tillAmount != null) lines.push(`Till: ${result.tillAmount}`);
  if (result.cashAmount != null) lines.push(`Cash: ${result.cashAmount}`);
  return lines.join("\n");
}

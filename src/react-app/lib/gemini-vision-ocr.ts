import { getAccessToken } from "@/react-app/lib/auth-token";

export type GeminiOcrTask =
  "generic_document" | "fuel_sales" | "mpesa_statement";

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

async function fileToBase64(
  file: File,
): Promise<{ mimeType: string; data: string }> {
  // Send the original uploaded bytes to vision OCR. Do not resize, crop, or
  // re-encode source photographs: faint handwritten digits depend on detail.
  const source = file;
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

async function callGemini<T>(
  file: File,
  task: GeminiOcrTask,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<T> {
  const { mimeType, data } = await fileToBase64(file);
  const token = accessToken ?? authTokenFromBrowser();
  // Without a deadline a stalled request leaves the scan spinning forever at
  // "5%", because the on-device fallback is only reached after this settles.
  const signal =
    typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
      ? AbortSignal.timeout(25_000)
      : undefined;
  const response = await fetch("/api/gemini-ocr", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ mimeType, data, task, context }),
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.success)
    throw new Error(
      String(
        payload?.error || `Gemini OCR request failed (${response.status})`,
      ),
    );
  return payload.extracted as T;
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
export async function geminiExtractFuelSales(
  file: File,
  context?: Record<string, unknown>,
  accessToken?: string | null,
): Promise<GeminiFuelResult> {
  return callGemini<GeminiFuelResult>(
    file,
    "fuel_sales",
    context || {},
    accessToken,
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

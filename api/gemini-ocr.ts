import {
  VISION_KEYS,
  readWithOtherServices,
  visionServices,
} from "../src/server/vercel-api/_lib/vision-fallback.js";
import {
  INTAKE_PROMPT,
  INTAKE_SCHEMA,
} from "../src/server/vercel-api/_lib/intake-prompt.js";
import type { IncomingMessage, ServerResponse } from "node:http";

// Vercel's Node runtime exposes a standard ServerResponse. Use it directly
// (setHeader/statusCode/end) instead of a bespoke res.status().setHeaders()
// chain: the latter is not part of the runtime and threw before the handler
// could return its own error, turning every call into FUNCTION_INVOCATION_FAILED.
type RequestLike = IncomingMessage & { body?: unknown };
type ResponseLike = ServerResponse;

const MAX_BYTES = 4_500_000;
const MAX_BASE64_CHARS = 6_100_000;
const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
  // Word, Excel and text files, sent as the text in them.
  "text/plain",
]);
// Google's `responseSchema` takes ONE type per field and `nullable: true`.
// A list of types ("number" or "null") is refused with HTTP 400, which failed every
// structured read and left handwriting to the on-device fallback.
const GENERIC_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    notes: { type: "array", items: { type: "string" } },
  },
  required: ["text", "confidence", "notes"],
};
const FUEL_SCHEMA = {
  type: "object",
  properties: {
    date: { type: "string", nullable: true },
    shift: { type: "string", nullable: true },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    pumps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          visiblePumpId: { type: "string", nullable: true },
          fuelType: { type: "string", nullable: true },
          openingReading: { type: "number", nullable: true },
          closingReading: { type: "number", nullable: true },
          openingLitres: { type: "number", nullable: true },
          closingLitres: { type: "number", nullable: true },
          writtenSalesAmount: { type: "number", nullable: true },
          writtenSalesLitres: { type: "number", nullable: true },
          evidence: { type: "string" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
        },
        required: [
          "visiblePumpId",
          "fuelType",
          "openingReading",
          "closingReading",
          "openingLitres",
          "closingLitres",
          "writtenSalesAmount",
          "writtenSalesLitres",
          "evidence",
          "confidence",
        ],
      },
    },
    expenses: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          amount: { type: "number", nullable: true },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          evidence: { type: "string" },
        },
        required: ["name", "amount", "confidence", "evidence"],
      },
    },
    tanks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          fuelType: { type: "string" },
          opening: { type: "number", nullable: true },
          closing: { type: "number", nullable: true },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          evidence: { type: "string" },
        },
        required: ["fuelType", "opening", "closing", "confidence", "evidence"],
      },
    },
    tillAmounts: { type: "array", items: { type: "number" } },
    tillAmount: { type: "number", nullable: true },
    cashAmount: { type: "number", nullable: true },
    totalSalesWritten: { type: "number", nullable: true },
    notes: { type: "array", items: { type: "string" } },
  },
  required: [
    "date",
    "shift",
    "confidence",
    "pumps",
    "expenses",
    "tanks",
    "tillAmounts",
    "tillAmount",
    "cashAmount",
    "totalSalesWritten",
    "notes",
  ],
};
const nullableNumber = { type: "number", nullable: true };
const nullableText = { type: "string", nullable: true };
/** A notebook page, exactly as written. No sums, no guesses, no matching. */
const NOTEBOOK_SCHEMA = {
  type: "object",
  properties: {
    date: nullableText,
    shift: nullableText,
    nozzles: {
      type: "array",
      items: {
        type: "object",
        properties: {
          nozzle: nullableText,
          fuel: nullableText,
          top_money: nullableNumber,
          top_litres: nullableNumber,
          bottom_money: nullableNumber,
          bottom_litres: nullableNumber,
          written_sales: nullableNumber,
          written_litres: nullableNumber,
          uncertain: { type: "array", items: { type: "string" } },
        },
        required: [
          "nozzle",
          "fuel",
          "top_money",
          "top_litres",
          "bottom_money",
          "bottom_litres",
          "written_sales",
          "written_litres",
          "uncertain",
        ],
      },
    },
    written_total_sales: nullableNumber,
    till_amounts: { type: "array", items: { type: "number" } },
    cash_amounts: { type: "array", items: { type: "number" } },
    less: nullableNumber,
    expenses: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          amount: nullableNumber,
          quantity: nullableNumber,
          unit_price: nullableNumber,
        },
        required: ["name", "amount", "quantity", "unit_price"],
      },
    },
    dipstick_petrol: nullableNumber,
    dipstick_diesel: nullableNumber,
    uncertain_fields: { type: "array", items: { type: "string" } },
  },
  required: [
    "date",
    "shift",
    "nozzles",
    "written_total_sales",
    "till_amounts",
    "cash_amounts",
    "less",
    "expenses",
    "dipstick_petrol",
    "dipstick_diesel",
    "uncertain_fields",
  ],
};
const NOTEBOOK_PROMPT = `Read this photo of a fuel station's shift notebook. Copy what is written. Never calculate, correct, complete or guess.

HOW THE PAGE IS LAID OUT
- Each nozzle is a pair of lines. Each line is "money reading - litres reading", for example 61,262,410.25 - 402,370.40.
- The FIRST line of a pair is the Top (closing) reading. The line under it is the Bottom (opening) reading. The nozzle's sales may be written under or beside the pair, often after "=>" or "=".
- The money reading is always the larger number of a line. It normally has 8 or 9 digits before the point, the litres reading 6 or 7. Both have two decimals.
- A nozzle with only ONE line written has only a Top: put null in both bottom fields. Do not take the next nozzle's line as its Bottom. The two lines of a pair start with the same digits; lines of different nozzles do not.
- Sometimes the two lines of a pair are written the other way round, smaller first. Keep the order of the page; do not swap them.
- After the nozzles come: Total sales, Expenses, Till (sometimes several amounts added together), Cash, and sometimes a Deepstick (dipstick) for petrol and diesel.

RULES
1. Return every pair on the page, in page order. Never invent a nozzle and never leave one out.
2. nozzle and fuel: only when written beside the pair ("4 petrol", "Pump A Diesel"). Otherwise null.
3. Read every digit separately. Compare 1/7, 0/6, 3/8, 5/6 and 4/9 with the same digit elsewhere on the page. Count the digits. "2,000" and "200" are different: check where the comma and the last zero are.
4. If a digit is doubtful, still give your best reading and add that field's name to that nozzle's "uncertain" list (or to uncertain_fields for the rest of the page). If it cannot be read at all, return null and list it.
   If the edge of the photo cuts off the start of a number, give only the digits you can see (33069700.40, not a guess at the missing first digit) and add the field to "uncertain". Spaces inside a number are separators: "33 069 700.40" is 33069700.40.
5. Crossed-out numbers do not count. Use the number written over or beside them.
6. written_sales, written_litres, written_total_sales, cash_amounts, less: only when they are written. Never work them out.
7. Expenses: one entry for each line, with the name as written, including notes in brackets such as (Advance). For "20 x 234.10 = 4,682" give quantity 20, unit_price 234.10 and amount 4682. Till (also when it stands between the expenses), Cash, Total sales, "Less", and the sum of the expenses are not expenses.
8. till_amounts: every till amount that is written separately. "44,870 + 8,000" is [44870, 8000].
   When the sum is written behind it ("50,000 + 100 => 50,100"), leave the sum out.
9. cash_amounts: every Cash line, in page order. less: the amount written as "Less".
10. Dipstick (written Deepstick, Deepstuck or similar): the first number is petrol, the second diesel, also when the second has no name beside it. It can be small, such as 400.
11. Some writers put a dash where the decimal point belongs: "1234,567-89" is 1234567.89 and "12,345-6" is 12345.6. The dash between money and litres is the longer one in the middle of the line.
12. An arrow "=>" or an equals sign before a number is not part of it. "Ksh" behind a number is not part of it.
13. date as YYYY-MM-DD and shift as Day or Night, only when written on the page.
Return JSON only.`;
const measure = {
  type: "object",
  nullable: true,
  properties: { value: nullableNumber, unit: nullableText },
  required: ["value", "unit"],
};
const QUALITY_SCHEMA = {
  type: "object",
  properties: {
    samples: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: nullableText,
          fuel: nullableText,
          batch: nullableText,
          supplier: nullableText,
          tested_by: nullableText,
          density: measure,
          temperature: measure,
          water: measure,
          sulphur: measure,
          flash_point: measure,
          colour: nullableText,
          appearance: nullableText,
          verdict: nullableText,
          uncertain: { type: "array", items: { type: "string" } },
        },
        required: [
          "date",
          "fuel",
          "batch",
          "supplier",
          "tested_by",
          "density",
          "temperature",
          "water",
          "sulphur",
          "flash_point",
          "colour",
          "appearance",
          "verdict",
          "uncertain",
        ],
      },
    },
  },
  required: ["samples"],
};
const QUALITY_PROMPT = `Read this fuel quality document: a laboratory certificate, a certificate of quality, a depot loading or delivery paper, or a handwritten test note. Copy what is written. Never calculate, convert or guess.

RULES
1. One entry in "samples" for each fuel sample or tank that has its own results. Most papers have one.
2. Certificates print the allowed limit beside the result ("min 720", "max 50", "720 - 775", "55 min"). Give only the measured RESULT, never the limit and never the test method number (ASTM D4052, ISO 3675).
3. Give every value with its unit exactly as printed: kg/m3, g/cm3, kg/L, ppm, mg/kg, % m/m, % v/v, C, F. Null when there is no unit.
4. density: the density at 15 C when it is printed, otherwise the density at 20 C or the observed one. temperature: the sample or observed temperature, not the 15 C or 20 C reference.
5. water is the water content. sulphur is the total sulphur content. Results such as "<10" are 10, "Nil" and "Trace" are null.
6. batch: the batch, tank, sample or certificate number, in that order. supplier: the company that supplied the fuel. tested_by: the laboratory or the person who signed the test.
7. date: the date of the test or sampling, else the issue date, as YYYY-MM-DD. Kenyan papers write the day first.
8. appearance: the words used, such as "Clear and bright" or "Hazy". verdict: "pass" when the paper says the sample passes, meets or conforms, "fail" when it says it does not, otherwise null.
9. Anything that is not on the paper is null. If a digit is doubtful, give your best reading and add that field's name to "uncertain".
Return JSON only.`;
const AGREEMENT_SCHEMA = {
  type: "object",
  properties: {
    is_agreement: { type: "boolean" },
    title: nullableText,
    kind: {
      type: "string",
      enum: [
        "supply",
        "lease",
        "employment",
        "service",
        "credit",
        "loan",
        "insurance",
        "partnership",
        "other",
      ],
    },
    reference: nullableText,
    parties: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          role: nullableText,
          phone: nullableText,
          email: nullableText,
          address: nullableText,
          id_number: nullableText,
        },
        required: ["name", "role", "phone", "email", "address", "id_number"],
      },
    },
    agreement_date: nullableText,
    start_date: nullableText,
    end_date: nullableText,
    term_months: nullableNumber,
    value: nullableNumber,
    currency: nullableText,
    value_per: {
      type: "string",
      enum: ["once", "month", "quarter", "year", "litre", "unknown"],
    },
    payment_terms: nullableText,
    notice_days: nullableNumber,
    renews_by_itself: { type: "boolean", nullable: true },
    signed: { type: "boolean" },
    signed_by: { type: "array", items: { type: "string" } },
    signed_date: nullableText,
    key_points: { type: "array", items: { type: "string" } },
    uncertain: { type: "array", items: { type: "string" } },
  },
  required: [
    "is_agreement",
    "title",
    "kind",
    "reference",
    "parties",
    "agreement_date",
    "start_date",
    "end_date",
    "term_months",
    "value",
    "currency",
    "value_per",
    "payment_terms",
    "notice_days",
    "renews_by_itself",
    "signed",
    "signed_by",
    "signed_date",
    "key_points",
    "uncertain",
  ],
};
const AGREEMENT_PROMPT = `Read this agreement: a contract, lease, supply or service agreement, employment letter, loan or insurance paper, printed or handwritten, possibly several pages. Copy what is written. Never guess.

RULES
1. is_agreement is false when the paper is something else, such as an invoice or a permit. Then leave the rest empty.
2. title: the heading as printed. reference: a contract, policy or file number.
3. parties: everyone the agreement is between, with the full legal name and the role it gives them (Landlord, Supplier, Employer, Borrower). Witnesses and advocates are not parties.
4. Dates as YYYY-MM-DD. Kenyan papers write the day first. agreement_date: the date it was made. start_date: when it takes effect; null when it is not said. end_date only when it is printed; otherwise null.
5. term_months: the length when it is written as a period ("two (2) years" is 24). Do not work it out from dates.
6. value: the main amount to be paid as a number, and value_per how often it is paid. A deposit or a penalty is not the main amount.
7. payment_terms: how and when it is paid, in the words of the paper, at most 200 letters.
8. notice_days: the notice for ending it, in days (one month is 30, three months is 90).
9. signed: true only when you see signatures, not empty signature lines. signed_by: the names beside the signatures. signed_date: the date written there.
10. key_points: up to eight short sentences on what each side must do, limits, penalties and how it ends. Nothing that is not in the paper.
11. Anything that is not on the paper is null. When a word or digit is doubtful, give your best reading and add that field's name to "uncertain".
Return JSON only.`;
const MPESA_SCHEMA = {
  type: "object",
  properties: {
    statementName: { type: "string", nullable: true },
    accountOrTill: { type: "string", nullable: true },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    transactions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string", nullable: true },
          time: { type: "string", nullable: true },
          receipt: { type: "string", nullable: true },
          details: { type: "string" },
          paidIn: { type: "number", nullable: true },
          balance: { type: "number", nullable: true },
          transactionType: { type: "string" },
          includeAsInflow: { type: "boolean" },
          exclusionReason: { type: "string", nullable: true },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          evidence: { type: "string" },
        },
        required: [
          "date",
          "time",
          "receipt",
          "details",
          "paidIn",
          "balance",
          "transactionType",
          "includeAsInflow",
          "exclusionReason",
          "confidence",
          "evidence",
        ],
      },
    },
    notes: { type: "array", items: { type: "string" } },
  },
  required: [
    "statementName",
    "accountOrTill",
    "confidence",
    "transactions",
    "notes",
  ],
};
function cors(origin?: string): Record<string, string> {
  const allowed =
    !origin ||
    origin === "https://fuel-app-mobile.pages.dev" ||
    origin === "https://fuel-app-mobile.vercel.app" ||
    origin.startsWith("http://localhost:") ||
    (origin.includes("fuel-app-mobile-") && origin.endsWith(".vercel.app"));
  return {
    "Access-Control-Allow-Origin": allowed
      ? origin || "*"
      : "https://fuel-app-mobile.pages.dev",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}
function json(
  res: ResponseLike,
  status: number,
  body: unknown,
  origin?: string,
) {
  res.statusCode = status;
  for (const [name, value] of Object.entries(cors(origin)))
    res.setHeader(name, value);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
  return res;
}
async function requireSupabaseUser(req: RequestLike): Promise<boolean> {
  const auth = req.headers.authorization;
  const token = String(Array.isArray(auth) ? auth[0] || "" : auth || "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key =
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  if (!token || !url || !key) return false;
  try {
    const r = await fetch(`${url.replace(/\/$/, "")}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${token}` },
    });
    return r.ok;
  } catch {
    return false;
  }
}
function promptFor(task: string, context?: Record<string, unknown>) {
  if (task === "shift_notebook")
    // No context on purpose: told the earlier readings, a model copies them.
    return { schema: NOTEBOOK_SCHEMA, text: NOTEBOOK_PROMPT };
  if (task === "fuel_quality")
    return { schema: QUALITY_SCHEMA, text: QUALITY_PROMPT };
  if (task === "agreement")
    return { schema: AGREEMENT_SCHEMA, text: AGREEMENT_PROMPT };
  if (task === "document_intake")
    return { schema: INTAKE_SCHEMA, text: INTAKE_PROMPT };
  const ctx = context ? JSON.stringify(context).slice(0, 30000) : "{}";
  if (task === "generic_document")
    return {
      schema: GENERIC_SCHEMA,
      text: `Visually OCR the ENTIRE supplied document/image. Preserve all visible text, numbers, dates, receipt codes, table rows and handwritten annotations in reading order. Do not summarize or infer. Do not correct ambiguous characters. If unreadable, retain the best literal transcription and mention the uncertainty. Return ONLY JSON. Context: ${ctx}`,
    };
  if (task === "mpesa_statement")
    return {
      schema: MPESA_SCHEMA,
      text: `You are FuelPro's precision financial-document vision extractor. Visually inspect the ENTIRE supplied M-PESA statement image/PDF, including multiple pages, tables, faint text and annotations. Extract every visibly present transaction. Preserve dates, times, receipt codes, customer/phone details, Paid In and Balance exactly as seen. Set includeAsInflow=true ONLY for genuine customer/merchant-payment inflows. Exclude loans, charges, fees, own-account transfers, reversals and other non-revenue movements, with a reason. Never invent missing values: use null and lower confidence when unreadable. If page overlap duplicates a transaction, keep one and note it. Return ONLY JSON. Context: ${ctx}`,
    };
  return {
    schema: FUEL_SCHEMA,
    text: `You are FuelPro's precision fuel-sales vision/OCR specialist. Visually inspect the ENTIRE supplied handwritten or printed fuel sales sheet. Read every number from the document itself; never guess from row order, common prices or prior examples. A pump block normally contains opening KSh totalizer, opening litres, closing KSh totalizer, closing litres and possibly handwritten sales. Preserve every visible number exactly. Calculate meter deltas internally and compare with written sales. If unclear, return null instead of inventing a digit. Do not create absent pumps. Only return fuel type or pump ID when explicitly visible or uniquely supported by context. Also inspect the entire page for deepstick/tank readings: identify Petrol/Diesel (and any other explicitly labelled fuel), preserve previous/opening and current/closing levels only when the labels or layout support that meaning, and return null for an absent side. Do not treat pump litres as tank dips. For every pump, expense and tank reading include the literal visible evidence and a confidence rating. Extract each separate till amount individually into tillAmounts, then return their visible total as tillAmount when the page provides it. Do not split a single printed till total into invented components. Extract cash and written total sales only when visibly labelled. A page with any unresolved arithmetic discrepancy must not be high confidence. Missing date/shift may be medium confidence. Never silently correct handwritten values; report discrepancies in notes. Return ONLY JSON. Context: ${ctx}`,
  };
}

// What answered last time is asked first. Before, a refused model was asked
// again for every document, up to nine times, before the one that works.
let worked: { model: string; form: number } | null = null;
/** Handwriting needs some thought; printed paper is read straight off. */
const CAREFUL = new Set(["shift_notebook", "fuel_sales"]);
const ONE_TRY_MS = 32_000;
const ALL_TRIES_MS = 55_000;

export default async function handler(req: RequestLike, res: ResponseLike) {
  const originHeader = req.headers.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    for (const [name, value] of Object.entries(cors(origin)))
      res.setHeader(name, value);
    res.end();
    return res;
  }
  if (req.method !== "POST")
    return json(res, 405, { success: false, error: "POST required" }, origin);
  if (!(await requireSupabaseUser(req)))
    return json(
      res,
      401,
      {
        success: false,
        error:
          "Authenticated FuelPro session required for Gemini document processing.",
      },
      origin,
    );
  const apiKey =
    process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || "";
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  const requestedModel = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const noKey = `The photo reader is not configured. Set one of these in Vercel: ${VISION_KEYS.join(", ")}.`;
  if (!apiKey && (Array.isArray(body.contents) || !visionServices().length))
    return json(res, 503, { success: false, error: noKey }, origin);
  if (Array.isArray(body.contents)) {
    const generationConfig = {
      ...(body.generationConfig && typeof body.generationConfig === "object"
        ? (body.generationConfig as Record<string, unknown>)
        : {}),
    };
    delete generationConfig.temperature;
    delete generationConfig.topP;
    delete generationConfig.topK;
    delete generationConfig.candidateCount;
    generationConfig.responseMimeType = "application/json";
    const callText = (model: string, config: Record<string, unknown>) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: body.contents,
            generationConfig: config,
          }),
        },
      );
    try {
      let model = requestedModel;
      let upstream = await callText(model, generationConfig);
      if (upstream.status === 404 && model !== "gemini-2.5-flash") {
        model = "gemini-2.5-flash";
        upstream = await callText(model, {
          ...generationConfig,
          thinkingConfig: { thinkingBudget: 8192 },
        });
      }
      const raw = await upstream.text();
      if (!upstream.ok)
        return json(
          res,
          502,
          {
            success: false,
            error: `Gemini upstream ${upstream.status}`,
            detail: raw.slice(0, 1200),
          },
          origin,
        );
      res.statusCode = 200;
      for (const [name, value] of Object.entries(cors(origin)))
        res.setHeader(name, value);
      res.setHeader("Content-Type", "application/json");
      res.end(raw);
      return res;
    } catch (error) {
      return json(
        res,
        502,
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        origin,
      );
    }
  }
  const mimeType = String(body.mimeType || "");
  const data = String(body.data || "");
  const task = String(body.task || "generic_document");
  const context =
    body.context && typeof body.context === "object"
      ? (body.context as Record<string, unknown>)
      : undefined;
  if (!ALLOWED_MIME.has(mimeType))
    return json(
      res,
      400,
      { success: false, error: `Unsupported MIME type: ${mimeType}` },
      origin,
    );
  if (
    !data ||
    data.length > MAX_BASE64_CHARS ||
    Math.floor((data.length * 3) / 4) > MAX_BYTES
  )
    return json(
      res,
      413,
      { success: false, error: "Document exceeds the AI proxy size limit." },
      origin,
    );
  if (
    ![
      "generic_document",
      "fuel_sales",
      "mpesa_statement",
      "shift_notebook",
      "fuel_quality",
      "document_intake",
      "agreement",
    ].includes(task)
  )
    return json(
      res,
      400,
      { success: false, error: "Unsupported OCR task." },
      origin,
    );
  const { text, schema } = promptFor(task, context);
  const callGemini = (
    model: string,
    generationConfig: Record<string, unknown>,
    ms: number,
  ) =>
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        signal: AbortSignal.timeout(ms),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: "You are a precision financial OCR system. Never hallucinate numbers; use null when uncertain.",
              },
            ],
          },
          contents: [
            {
              role: "user",
              parts: [{ text }, { inlineData: { mimeType, data } }],
            },
          ],
          generationConfig,
        }),
      },
    );
  /** Another service's reading, or the reason there is none. */
  const others = async (reason: string) => {
    const { result, failures } = await readWithOtherServices({
      mimeType,
      data,
      prompt: text,
      schema,
    });
    if (result)
      return json(res, 200, { success: true, task, ...result }, origin);
    return json(
      res,
      502,
      {
        success: false,
        error: [reason, ...failures].filter(Boolean).join("; "),
      },
      origin,
    );
  };
  if (!apiKey) return others("");
  try {
    // Try the configured model, then known-good fallbacks. Any model/config
    // rejection (404 unknown model, 400 unsupported thinking/schema option, 429
    // quota, 5xx overload) moves to the next candidate instead of failing the
    // whole scan; only an exhausted chain returns an error.
    const base = {
      responseMimeType: "application/json",
      responseSchema: schema,
    };
    const careful = CAREFUL.has(task);
    const forms = (m: string): Record<string, unknown>[] => [
      {
        ...base,
        thinkingConfig: m.includes("2.5")
          ? { thinkingBudget: careful ? 4096 : 0 }
          : { thinkingLevel: careful ? "medium" : "low" },
      },
      base,
      // Plain JSON, should a model refuse the schema itself.
      { responseMimeType: "application/json" },
    ];
    const models = [
      ...new Set([requestedModel, "gemini-3.6-flash", "gemini-2.5-flash"]),
    ];
    const order = models.flatMap((m) =>
      forms(m).map((config, form) => ({ model: m, form, config })),
    );
    if (worked) {
      const w = worked;
      const at = order.findIndex(
        (c) => c.model === w.model && c.form === w.form,
      );
      if (at > 0) order.unshift(...order.splice(at, 1));
    }
    const until = Date.now() + ALL_TRIES_MS;
    const skip = new Set<string>();
    let model = requestedModel;
    let upstream: Response | undefined;
    let failure = "";
    for (const c of order) {
      const left = until - Date.now();
      if (skip.has(c.model) || left < 4_000) continue;
      model = c.model;
      try {
        upstream = await callGemini(
          c.model,
          c.config,
          Math.min(ONE_TRY_MS, left),
        );
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
        skip.add(c.model);
        continue;
      }
      if (upstream.ok) {
        worked = { model: c.model, form: c.form };
        break;
      }
      if (upstream.status === 401 || upstream.status === 403) break;
      // Only a refused option is worth asking the same model again without it.
      if (upstream.status !== 400) skip.add(c.model);
    }
    if (!upstream) return others(failure || "No Gemini model available.");
    const raw = await upstream.text();
    if (!upstream.ok) return others(`Gemini upstream ${upstream.status}`);
    const response = JSON.parse(raw);
    const output =
      response.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text || "")
        .join("") || "";
    if (!output) return others("Gemini returned no structured OCR result.");
    let extracted: unknown;
    try {
      extracted = JSON.parse(output);
    } catch {
      return others("Gemini returned invalid structured OCR JSON.");
    }
    return json(
      res,
      200,
      { success: true, provider: "gemini", model, task, extracted },
      origin,
    );
  } catch (error) {
    return others(error instanceof Error ? error.message : String(error));
  }
}

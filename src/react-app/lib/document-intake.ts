/**
 * One file, many destinations. Whatever is uploaded anywhere in the app is
 * read for everything the station keeps: fuel deliveries, expenses, shop
 * stock, M-PESA payments, customer fuel, tank readings, suppliers, permits,
 * staff, fuel certificates and shift reports.
 *
 * This file only reads, checks and compares. Nothing here saves: the operator
 * sees what was found, corrects it and presses Save (`DocumentIntake.tsx`).
 */
import type { About } from "@/react-app/lib/document-filing";
import { normalizeFuelType } from "@/react-app/config/pricing";
import {
  extractComplianceFieldsFromText,
  docKind,
  isCatalogueDocType,
  neverExpires,
  parseDateToken,
} from "@/react-app/lib/compliance-doc-parser";
import {
  parseCertificateText,
  type QualityDraft,
} from "@/react-app/lib/fuel-quality";
import { isName, sameExpense, unclear } from "@/react-app/lib/expense-check";
import { parseMpesaLines } from "@/react-app/lib/mpesa-statement-parser";

export type { About };

export type IntakeKind =
  | "delivery"
  | "expense"
  | "product"
  | "payment"
  | "customerFuel"
  | "tank"
  | "supplier"
  | "permit"
  | "agreement"
  | "business"
  | "employee"
  | "quality";

export interface IntakeField {
  key: string;
  label: string;
  type?: "text" | "number" | "date" | "time" | "fuel" | "choice";
  required?: boolean;
  options?: Array<[string, string]>;
}

export interface KindInfo {
  /** "fuel delivery", for "2 fuel deliveries" */
  one: string;
  many: string;
  /** Where it goes, as the person knows it. */
  place: string;
  tab: string;
  subTab?: string;
  fields: IntakeField[];
}

const date = { key: "date", label: "Date", type: "date" } as const;
const number = (key: string, label: string, required = false): IntakeField => ({
  key,
  label,
  type: "number",
  required,
});
const words = (key: string, label: string, required = false): IntakeField => ({
  key,
  label,
  required,
});

export const EXPENSE_CATEGORIES: Array<[string, string]> = [
  ["fuel_purchase", "Fuel Purchase"],
  ["salaries", "Salaries & Wages"],
  ["maintenance", "Maintenance"],
  ["transport", "Transport & Logistics"],
  ["rent", "Rent & Utilities"],
  ["supplies", "Office Supplies"],
  ["taxes", "Taxes & Licenses"],
  ["other", "Other"],
];
const METHODS = ["Cash", "Bank Transfer", "M-PESA", "Card", "Cheque"];

export const KINDS: Record<IntakeKind, KindInfo> = {
  delivery: {
    one: "fuel delivery",
    many: "fuel deliveries",
    place: "Fuel Offloading, Deliveries",
    tab: "offloading",
    fields: [
      { ...date, required: true },
      { key: "time", label: "Time", type: "time" },
      { key: "fuel", label: "Fuel", type: "fuel", required: true },
      number("quantity", "Litres", true),
      number("rate", "Price per litre", true),
      number("total", "Total amount"),
      words("supplier", "Supplier", true),
      words("truck", "Truck registration", true),
      words("driver", "Driver", true),
      words("invoiceNo", "Invoice or delivery note no."),
    ],
  },
  expense: {
    one: "expense",
    many: "expenses",
    place: "Expense Tracker",
    tab: "expenses",
    fields: [
      { ...date, required: true },
      words("description", "Description", true),
      number("amount", "Amount", true),
      {
        key: "category",
        label: "Category",
        type: "choice",
        options: EXPENSE_CATEGORIES,
      },
      {
        key: "method",
        label: "Paid by",
        type: "choice",
        options: METHODS.map((m) => [m, m]),
      },
      words("vendor", "Paid to"),
      words("reference", "Receipt or reference no."),
    ],
  },
  product: {
    one: "stock item",
    many: "stock items",
    place: "Stock Management, Products",
    tab: "inventory",
    subTab: "products",
    fields: [
      words("name", "Product", true),
      words("sku", "SKU"),
      number("quantity", "Quantity"),
      {
        key: "mode",
        label: "The quantity is",
        type: "choice",
        options: [
          ["received", "received, add it"],
          ["count", "what is in stock now"],
        ],
      },
      number("cost", "Cost price"),
      number("price", "Selling price"),
      words("category", "Category"),
    ],
  },
  payment: {
    one: "M-PESA payment",
    many: "M-PESA payments",
    place: "Live Transaction",
    tab: "livetransaction",
    fields: [
      { ...date, required: true },
      { key: "time", label: "Time", type: "time" },
      words("receipt", "M-PESA code", true),
      number("amount", "Amount", true),
      words("payer", "From"),
      words("details", "Details"),
    ],
  },
  customerFuel: {
    one: "customer fuel entry",
    many: "customer fuel entries",
    place: "Fuel Statement Report",
    tab: "delivery",
    fields: [
      { ...date, required: true },
      words("customer", "Customer", true),
      words("reg", "Vehicle", false),
      { key: "fuel", label: "Fuel", type: "fuel" },
      number("litres", "Litres"),
      number("amount", "Amount", true),
      {
        key: "entry",
        label: "This is",
        type: "choice",
        options: [
          ["supplied", "fuel taken"],
          ["payment", "a payment"],
        ],
      },
      words("driver", "Driver"),
    ],
  },
  tank: {
    one: "tank reading",
    many: "tank readings",
    place: "Stock Management, Tank Monitor",
    tab: "inventory",
    subTab: "tankmonitor",
    fields: [
      { ...date, required: true },
      { key: "time", label: "Time", type: "time" },
      { key: "fuel", label: "Fuel", type: "fuel", required: true },
      number("litres", "Litres in tank", true),
      number("water", "Water (mm)"),
      number("temperature", "Temperature (°C)"),
    ],
  },
  supplier: {
    one: "supplier",
    many: "suppliers",
    place: "Supplier Management",
    tab: "suppliers",
    fields: [
      words("name", "Name", true),
      words("contact", "Contact person"),
      words("phone", "Phone"),
      words("email", "Email"),
      words("address", "Address"),
    ],
  },
  permit: {
    one: "permit or licence",
    many: "permits and licences",
    place: "Compliance",
    tab: "regional",
    fields: [
      words("name", "Document", true),
      words("issuer", "Issued by"),
      words("reference", "Number"),
      { key: "issued", label: "Issued", type: "date" },
      { key: "expires", label: "Expires", type: "date" },
    ],
  },
  agreement: {
    one: "agreement",
    many: "agreements",
    place: "Agreements",
    tab: "agreements",
    fields: [
      words("title", "Title", true),
      words("party", "Other party"),
      words("reference", "Number"),
      { key: "starts", label: "First day", type: "date" },
      { key: "expires", label: "Last day", type: "date" },
      { key: "amount", label: "Amount", type: "number" },
    ],
  },
  business: {
    one: "set of business details",
    many: "sets of business details",
    place: "Settings, Business",
    tab: "settings",
    subTab: "company",
    fields: [
      words("name", "Name", true),
      words("pin", "KRA PIN"),
      words("registration", "Company number"),
      words("vat", "VAT number"),
      words("poBox", "Postal address"),
      words("street", "Street"),
      words("town", "Town"),
      words("county", "County"),
      words("phone", "Phone"),
      words("email", "Email"),
    ],
  },
  employee: {
    one: "employee",
    many: "employees",
    place: "Payroll System",
    tab: "payroll",
    fields: [
      words("name", "Name", true),
      words("role", "Role"),
      words("phone", "Phone"),
      number("salary", "Basic salary"),
      words("employeeId", "Employee ID"),
    ],
  },
  quality: {
    one: "fuel quality test",
    many: "fuel quality tests",
    place: "Fuel Type Manager, Fuel Quality",
    tab: "fueltypes",
    subTab: "quality",
    fields: [
      { ...date, required: true },
      { key: "fuel", label: "Fuel", type: "fuel", required: true },
      words("batch", "Batch or certificate no.", true),
      words("supplier", "Supplier"),
      number("density", "Density (kg/m³)", true),
      number("temperature", "Temperature (°C)"),
      number("water", "Water (ppm)"),
      number("sulphur", "Sulphur (ppm)"),
      number("flash", "Flash point (°C)"),
      words("testedBy", "Tested by"),
    ],
  },
};

export interface IntakeItem {
  id: string;
  kind: IntakeKind;
  fields: Record<string, string>;
  /** Fields the reader was not sure of. */
  check: string[];
  /** What the operator should know about this entry. */
  note?: string;
  /** Kept as read, for what the form does not show. */
  extra?: Record<string, unknown>;
}

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

/** "KSh 1,234.50", "1 234,50 L" → "1234.5"; "" when there is no number. */
export function toNumber(v: unknown): string {
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s = String(v ?? "")
    .replace(/(?<=\d) (?=\d{3}\b)/g, "")
    .replace(/,(?=\d{3}\b)/g, "");
  const m = /-?\d+(?:[.,]\d+)?/.exec(s);
  if (!m) return "";
  const n = Number(m[0].replace(",", "."));
  return Number.isFinite(n) ? String(n) : "";
}

export function toDay(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  const short = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})\b/.exec(s);
  return (
    parseDateToken(short ? `${short[1]}/${short[2]}/20${short[3]}` : s) || ""
  );
}

export const toTime = (v: unknown): string => {
  const m = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?/i.exec(String(v ?? ""));
  if (!m) return "";
  let h = Number(m[1]);
  if (/pm/i.test(m[3] || "") && h < 12) h += 12;
  if (/am/i.test(m[3] || "") && h === 12) h = 0;
  return h < 24 ? `${String(h).padStart(2, "0")}:${m[2]}` : "";
};

const clean = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();
const n = (v: string | undefined) => Number(v) || 0;
const same = (a: unknown, b: unknown) =>
  clean(a)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "") ===
  clean(b)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const r2 = (x: number) => Math.round(x * 100) / 100;

let count = 0;
const nextId = () => `in_${Date.now().toString(36)}_${(count += 1)}`;

const categoryOf = (text: string): string => {
  const t = text.toLowerCase();
  if (EXPENSE_CATEGORIES.some(([v]) => v === t)) return t;
  if (/salar|wage|payroll|allowance/.test(t)) return "salaries";
  if (/repair|maint|spare|service|tyre|nozzle|hose/.test(t))
    return "maintenance";
  if (/transport|freight|fare|logistic|delivery fee|haulage/.test(t))
    return "transport";
  if (/rent|electric|power|kplc|token|water bill|internet|airtime/.test(t))
    return "rent";
  if (/station(e|a)ry|paper|toner|cleaning|soap|office/.test(t))
    return "supplies";
  if (/tax|licen[cs]e|permit|levy|kra|county/.test(t)) return "taxes";
  if (/fuel purchase/.test(t)) return "fuel_purchase";
  return "other";
};
const methodOf = (text: string): string => {
  const t = text.toLowerCase();
  if (/m-?pesa|till|paybill|buy goods/.test(t)) return "M-PESA";
  if (/cheque|check/.test(t)) return "Cheque";
  if (/card|visa/.test(t)) return "Card";
  if (/bank|eft|rtgs|transfer/.test(t)) return "Bank Transfer";
  return t ? "Cash" : "";
};

/**
 * The same checks for every entry, however it was read: missing figures that
 * follow from the others are filled in, and figures that contradict each
 * other are marked.
 */
export function tidyItem(item: IntakeItem, today: string): IntakeItem {
  const f = { ...item.fields };
  const check = new Set(item.check);
  let note = item.note;
  for (const d of KINDS[item.kind].fields)
    if (d.type === "date" && f[d.key] && d.key !== "expires") {
      // A date after today was misread, or its day and month are swapped.
      if (f[d.key] > today) {
        check.add(d.key);
        note ??= "The date is after today.";
      }
    }
  if (item.kind === "delivery") {
    const [q, r, t] = [n(f.quantity), n(f.rate), n(f.total)];
    if (q && t && !r) f.rate = String(r2(t / q));
    else if (r && t && !q) f.quantity = String(r2(t / r));
    else if (q && r && !t) f.total = String(r2(q * r));
    else if (q && r && t && Math.abs(q * r - t) > Math.max(5, t * 0.002)) {
      for (const k of ["quantity", "rate", "total"]) check.add(k);
      note = `Litres x price is ${r2(q * r).toLocaleString("en-US")}, the paper says ${t.toLocaleString("en-US")}.`;
    }
    if (f.truck) f.truck = f.truck.toUpperCase();
  }
  // A figure that slipped into a column of words is not kept as the words.
  for (const d of KINDS[item.kind].fields) {
    const why = wrongWords(item.kind, d.key, f[d.key]);
    if (!why) continue;
    f[d.key] = "";
    check.add(d.key);
    note = note ? `${note} ${why}` : why;
  }
  if (item.kind === "expense") {
    if (!f.description && isName(f.vendor))
      f.description = `Paid to ${f.vendor}`;
    f.category ||= categoryOf(`${f.description} ${f.vendor}`);
    f.method ||= "Cash";
  }
  if (item.kind === "business" && f.pin) {
    f.pin = f.pin.toUpperCase().replace(/\s/g, "");
    if (!/^[AP]\d{9}[A-Z]$/.test(f.pin)) check.add("pin");
  }
  if (item.kind === "product") f.mode ||= "received";
  if (item.kind === "customerFuel") f.entry ||= "supplied";
  return { ...item, fields: f, check: [...check], note };
}

/** Words that must name something: a person, a firm or a thing. */
const NAMED = new Set([
  "name",
  "supplier",
  "driver",
  "customer",
  "contact",
  "title",
  "party",
]);
/** Why a field cannot hold this, or null. "3" is no expense and no driver. */
function wrongWords(
  kind: IntakeKind,
  key: string,
  v: string | undefined,
): string | null {
  if (!v?.trim()) return null;
  if (kind === "expense" && key === "description") return unclear(v);
  if (!NAMED.has(key) || isName(v)) return null;
  const label = KINDS[kind].fields.find((f) => f.key === key)?.label || key;
  return `The ${label.toLowerCase()} cannot be "${v.trim()}".`;
}

const make = (
  kind: IntakeKind,
  fields: Record<string, string>,
  check: string[] = [],
  extra?: Record<string, unknown>,
): IntakeItem => ({ id: nextId(), kind, fields, check, extra });

const ONCE: IntakeKind[] = [
  "expense",
  "payment",
  "delivery",
  "customerFuel",
  "tank",
  "employee",
];
/** The same entry a second time, as from two photos of one page. */
export const sameItem = (a: IntakeItem, b: IntakeItem): boolean =>
  a.kind === b.kind &&
  ONCE.includes(a.kind) &&
  KINDS[a.kind].fields.every(
    (d) =>
      clean(a.fields[d.key]).toLowerCase() ===
      clean(b.fields[d.key]).toLowerCase(),
  );

/**
 * What is worth showing of a paper: expenses without a word of what they were
 * for do not belong there, and of two that are the same the fuller one stays.
 */
export function worthSaving(items: IntakeItem[]): {
  items: IntakeItem[];
  left: number;
} {
  const words = (i: IntakeItem) => ({
    date: i.fields.date || "",
    amount: Number(i.fields.amount) || 0,
    description: i.fields.description || "",
    reference: i.fields.reference || "",
  });
  const filled = (i: IntakeItem) =>
    Object.values(i.fields).filter((v) => v?.trim()).length - i.check.length;
  const kept: IntakeItem[] = [];
  for (const i of items) {
    if (i.kind === "expense" && !i.fields.description?.trim()) continue;
    const n = kept.findIndex(
      (k) =>
        sameItem(k, i) ||
        (k.kind === "expense" &&
          i.kind === "expense" &&
          sameExpense(words(k), words(i))),
    );
    if (n < 0) kept.push(i);
    else if (filled(i) > filled(kept[n])) kept[n] = i;
  }
  return { items: kept, left: items.length - kept.length };
}

/** Required fields that are still empty or wrong. */
export function missingIn(item: IntakeItem): string[] {
  return KINDS[item.kind].fields
    .filter((f) => {
      const v = (item.fields[f.key] || "").trim();
      if (f.type === "number" && v && !Number.isFinite(Number(v))) return true;
      if (wrongWords(item.kind, f.key, v)) return true;
      if (!f.required) return false;
      return f.type === "number" ? !(Number(v) > 0) : !v;
    })
    .map((f) => f.label);
}

/* ------------------------------------------------------------------ */
/* From the AI reader                                                  */
/* ------------------------------------------------------------------ */

const AI: Array<[string, IntakeKind, Record<string, string>]> = [
  [
    "fuel_deliveries",
    "delivery",
    {
      date: "date",
      time: "time",
      fuel: "fuel",
      litres: "quantity",
      price_per_litre: "rate",
      amount: "total",
      supplier: "supplier",
      truck: "truck",
      driver: "driver",
      document_number: "invoiceNo",
    },
  ],
  [
    "expenses",
    "expense",
    {
      date: "date",
      description: "description",
      amount: "amount",
      category: "category",
      payment_method: "method",
      paid_to: "vendor",
      reference: "reference",
    },
  ],
  [
    "stock_items",
    "product",
    {
      name: "name",
      code: "sku",
      quantity: "quantity",
      meaning: "mode",
      cost_price: "cost",
      selling_price: "price",
      category: "category",
    },
  ],
  [
    "customer_fuel",
    "customerFuel",
    {
      date: "date",
      customer: "customer",
      vehicle: "reg",
      fuel: "fuel",
      litres: "litres",
      amount: "amount",
      meaning: "entry",
      driver: "driver",
    },
  ],
  [
    "payments_received",
    "payment",
    {
      date: "date",
      time: "time",
      code: "receipt",
      amount: "amount",
      payer: "payer",
      details: "details",
    },
  ],
  [
    "tank_readings",
    "tank",
    {
      date: "date",
      time: "time",
      fuel: "fuel",
      litres: "litres",
      water_mm: "water",
      temperature: "temperature",
    },
  ],
  [
    "suppliers",
    "supplier",
    {
      name: "name",
      contact_person: "contact",
      phone: "phone",
      email: "email",
      address: "address",
    },
  ],
  [
    "permits",
    "permit",
    {
      name: "name",
      issuer: "issuer",
      number: "reference",
      issue_date: "issued",
      expiry_date: "expires",
    },
  ],
  [
    "agreements",
    "agreement",
    {
      title: "title",
      other_party: "party",
      reference: "reference",
      start_date: "starts",
      end_date: "expires",
      amount: "amount",
    },
  ],
  [
    "station_details",
    "business",
    {
      name: "name",
      tax_pin: "pin",
      registration_number: "registration",
      vat_number: "vat",
      postal_address: "poBox",
      street: "street",
      town: "town",
      county: "county",
      phone: "phone",
      email: "email",
    },
  ],
  [
    "employees",
    "employee",
    {
      name: "name",
      role: "role",
      phone: "phone",
      basic_salary: "salary",
      employee_number: "employeeId",
    },
  ],
];

const value = (kind: IntakeKind, key: string, raw: unknown): string => {
  const f = KINDS[kind].fields.find((x) => x.key === key);
  if (f?.type === "number") return toNumber(raw);
  if (f?.type === "date") return toDay(raw);
  if (f?.type === "time") return toTime(raw);
  const s = clean(raw);
  if (/^(null|none|n\/a|unknown|-+)$/i.test(s)) return "";
  if (key === "category" && kind === "expense") return s ? categoryOf(s) : "";
  if (key === "method") return methodOf(s);
  if (key === "mode") return /count|stock/i.test(s) ? "count" : "received";
  if (key === "entry") return /pay/i.test(s) ? "payment" : "supplied";
  return s;
};

export interface AiReading {
  items: IntakeItem[];
  /** The document as a whole, for filing it. */
  about: About;
  /** The file is, or has, one of these; each has its own careful reader. */
  certificate: boolean;
  notebook: boolean;
  shiftReport: boolean;
  statement: boolean;
}

/** The model's JSON as entries. Never trusts its shape. */
export function fromAi(raw: unknown, today: string): AiReading {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const items: IntakeItem[] = [];
  for (const [list, kind, map] of AI)
    for (const row of Array.isArray(r[list]) ? r[list] : []) {
      if (!row || typeof row !== "object") continue;
      const fields: Record<string, string> = {};
      for (const [from, to] of Object.entries(map))
        fields[to] = value(kind, to, row[from]);
      const unsure = (Array.isArray(row.uncertain) ? row.uncertain : [])
        .map((u: unknown) => map[String(u)])
        .filter(Boolean);
      const page = Number(row.page);
      const item = tidyItem(
        make(kind, fields, unsure, page > 0 ? { page } : undefined),
        today,
      );
      // A heading or an empty row has nothing to keep.
      const real = KINDS[kind].fields.some(
        (f) => f.required && f.type !== "date" && item.fields[f.key],
      );
      if (real) items.push(item);
    }
  const named = (v: unknown) => {
    const s = clean(v);
    return /^(null|none|n\/a|unknown|-+)$/i.test(s) ? "" : s;
  };
  return {
    items,
    about: {
      type: named(r.document_type),
      title: named(r.document_title).slice(0, 120),
      party: named(r.document_party).slice(0, 60),
      date: /^\d{4}-\d{2}$/.test(named(r.document_date))
        ? named(r.document_date)
        : toDay(r.document_date),
      words: (Array.isArray(r.document_subjects) ? r.document_subjects : [])
        .map(named)
        .filter(Boolean)
        .slice(0, 8),
    },
    certificate: r.has_fuel_certificate === true,
    notebook: r.has_shift_notebook === true,
    shiftReport: r.has_shift_report === true,
    statement: r.has_mpesa_statement === true,
  };
}

/** Fuel certificates come from their own reader. */
export function fromCertificates(
  drafts: QualityDraft[],
  today: string,
): IntakeItem[] {
  const s = (x: number | null) => (x === null ? "" : String(x));
  const names: Record<string, string> = {
    fuelType: "fuel",
    batchNumber: "batch",
    waterContent: "water",
    sulfurContent: "sulphur",
    flashPoint: "flash",
  };
  return drafts.map((d) =>
    tidyItem(
      make(
        "quality",
        {
          date: d.date,
          fuel: d.fuelType,
          batch: d.batchNumber,
          supplier: d.supplier,
          density: s(d.density),
          temperature: s(d.temperature),
          water: s(d.waterContent),
          sulphur: s(d.sulfurContent),
          flash: s(d.flashPoint),
          testedBy: d.testedBy,
        },
        d.check.map((k) => names[k] ?? k),
        { color: d.color, appearance: d.appearance, verdict: d.verdict },
      ),
      today,
    ),
  );
}

/** What official papers say about the business itself, all pages together. */
export function businessIn(pages: string[], today: string): IntakeItem | null {
  const own = pages.filter((t) =>
    /tax\s+compliance|PIN\s+certificate|companies\s+(act|registry)|petroleum\s+business\s+licen[cs]e|business\s+permit/i.test(
      t,
    ),
  );
  if (!own.length) return null;
  const find = (re: RegExp) => {
    for (const t of own) {
      const m = re.exec(t);
      if (m) return clean(m[1]).replace(/[,.;]+$/, "");
    }
    return "";
  };
  const f: Record<string, string> = {
    pin: find(/\b([AP]\d{9}[A-Z])\b/),
    name:
      find(/company\s+name\s+([A-Z][^\n]{3,60})/i) ||
      find(/granted\s+to\s+(.{3,60}?)\s+of\s+P/i) ||
      find(/taxpayer\s+name\s+([A-Z][^\n]{3,60})/i),
    registration: find(/\b((?:CPR|PVT)[-/][\w/-]{5,20})/),
    poBox: "",
  };
  for (const t of own) {
    const m = /P\.?\s*O\.?\s*Box\s*:?\s*(\d+)(?:[^\d]{1,20}(\d{5})\b)?/i.exec(
      t,
    );
    // The box of the business, not the one of the office that wrote the paper.
    if (!m || !/taxpayer|companies\s+registry|granted/i.test(t)) continue;
    const at =
      /postal\s+address[^\d]{0,20}(\d+)[^\d]{1,6}(\d{5})/i.exec(t) ?? m;
    f.poBox = `P.O. Box ${at[1]}${at[2] ? ` - ${at[2]}` : ""}`;
    break;
  }
  if (!f.name || !f.pin) return null;
  return tidyItem(make("business", f, ["name", "poBox"]), today);
}

/* ------------------------------------------------------------------ */
/* From tables                                                         */
/* ------------------------------------------------------------------ */

type Columns = Array<[string, RegExp]>;
const WHEN: [string, RegExp] = ["date", /\bdate\b|^day$/i];

/** Tried in this order; the first kind whose needed columns are all there. */
const TABLES: Array<{
  kind: IntakeKind;
  columns: Columns;
  needs: string[];
  /** Columns that say it is another kind of table. */
  not?: RegExp;
}> = [
  {
    kind: "payment",
    columns: [
      ["receipt", /receipt|m-?pesa (code|ref)|transaction (id|code)/i],
      ["date", /completion|date|time/i],
      ["details", /details|description/i],
      ["amount", /paid in|amount received|credit/i],
      ["payer", /payer|sender|customer|phone|from/i],
    ],
    needs: ["receipt", "amount", "date"],
  },
  {
    kind: "delivery",
    columns: [
      WHEN,
      ["supplier", /supplier|supplied by|oil (company|marketer)|depot/i],
      ["truck", /truck|tanker|vehicle|reg/i],
      ["driver", /driver/i],
      ["fuel", /fuel|product|grade|type/i],
      ["quantity", /litre|liter|quantity|qty|volume|\(l\)/i],
      ["rate", /rate|price|per l/i],
      ["total", /total|amount|value/i],
      ["invoiceNo", /invoice|delivery note|d\/?note|loading|order no|ref/i],
      ["time", /^time$/i],
    ],
    needs: ["supplier", "fuel", "quantity"],
  },
  {
    kind: "customerFuel",
    columns: [
      WHEN,
      ["customer", /customer|client|account|company/i],
      ["reg", /reg|vehicle|truck|plate/i],
      ["fuel", /fuel|product/i],
      ["litres", /litre|liter|qty|quantity|volume/i],
      ["amount", /amount|total|value/i],
      ["driver", /driver|name/i],
    ],
    needs: ["date", "reg", "litres", "amount"],
  },
  {
    kind: "tank",
    columns: [
      WHEN,
      ["time", /^time$/i],
      ["fuel", /fuel|product|tank/i],
      ["litres", /litre|liter|level|volume|closing|dip/i],
      ["water", /water/i],
      ["temperature", /temp/i],
    ],
    needs: ["date", "fuel", "litres"],
    not: /amount|price|supplier|customer|driver|rate|ksh/i,
  },
  {
    kind: "product",
    columns: [
      ["sku", /sku|barcode|item (code|no)|product (code|no)|^code$/i],
      ["name", /product|item|name|description/i],
      ["quantity", /qty|quantity|stock|balance|on hand|units?\b/i],
      ["cost", /cost|buying|purchase|unit price/i],
      ["price", /selling|retail|sale price|price/i],
      ["category", /category|group/i],
    ],
    needs: ["name", "quantity"],
    not: /salary|driver|litre|supplier name/i,
  },
  {
    kind: "expense",
    columns: [
      WHEN,
      ["description", /description|details|particular|expense|item|purpose/i],
      ["amount", /amount|cost|total|ksh|value/i],
      ["category", /category|type/i],
      ["vendor", /paid to|vendor|payee|supplier/i],
      ["method", /method|paid by|mode/i],
      ["reference", /receipt|reference|ref|voucher|invoice/i],
    ],
    needs: ["date", "description", "amount"],
    not: /litre|salary|paid in|withdrawn|balance/i,
  },
  {
    kind: "supplier",
    columns: [
      ["name", /supplier|company|name/i],
      ["contact", /contact/i],
      ["phone", /phone|mobile|tel/i],
      ["email", /e-?mail/i],
      ["address", /address|location|town/i],
    ],
    needs: ["name", "phone"],
    not: /salary|employee|staff|amount|vehicle|debt/i,
  },
];

function mapHeader(row: string[], columns: Columns): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const [key, re] of columns) {
    const i = row.findIndex((c, j) => !used.has(j) && c && re.test(c));
    if (i >= 0) {
      out[key] = i;
      used.add(i);
    }
  }
  return out;
}

/** Read one sheet by its column names. Exact: no guessing at what is meant. */
export function fromTable(rows: string[][], today: string): IntakeItem[] {
  let best: {
    at: number;
    kind: IntakeKind;
    map: Record<string, number>;
  } | null = null;
  for (let at = 0; at < Math.min(rows.length, 40) && !best; at++) {
    const row = rows[at];
    // A heading is made of words.
    if (
      row.filter(Boolean).length < 2 ||
      row.some((c) => /^\d[\d,.]*$/.test(c))
    )
      continue;
    for (const t of TABLES) {
      if (t.not?.test(row.join(" "))) continue;
      const map = mapHeader(row, t.columns);
      if (!t.needs.every((k) => k in map)) continue;
      best = { at, kind: t.kind, map };
      break;
    }
  }
  if (!best) return [];
  const { at, kind, map } = best;
  // The customer's name stands above the table of a statement.
  const above = rows.slice(0, at).flat().filter(Boolean).join("\n");
  const title =
    /(?:delivered to|customer|client|account(?: name)?)\s*[:-]?\s*\n?\s*([^\n]{3,60})/i.exec(
      above,
    )?.[1] ?? "";
  const out: IntakeItem[] = [];
  for (const row of rows.slice(at + 1)) {
    if (!row.some(Boolean)) continue;
    if (/^(grand\s+|sub\s*-?)?totals?\b/i.test(row.find(Boolean) || ""))
      continue;
    const fields: Record<string, string> = {};
    for (const [key, i] of Object.entries(map))
      fields[key] = value(kind, key, row[i]);
    if (kind === "payment" && map.date !== undefined)
      fields.time = toTime(row[map.date]);
    if (kind === "customerFuel") {
      fields.customer ||= clean(title);
      const pays = /payment/i.test(row.join(" ")) || n(fields.amount) < 0;
      fields.entry = pays ? "payment" : "supplied";
      fields.amount = fields.amount.replace(/^-/, "");
    }
    // A table of everything in stock is a count, not a delivery.
    if (kind === "product")
      fields.mode = /on hand|stock|balance/i.test(rows[at][map.quantity])
        ? "count"
        : "received";
    const item = tidyItem(make(kind, fields), today);
    const needed = TABLES.find((t) => t.kind === kind)!.needs.filter(
      (k) => k !== "date",
    );
    if (needed.every((k) => item.fields[k] && item.fields[k] !== "0"))
      out.push(item);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* From printed text, when no AI reader answers                        */
/* ------------------------------------------------------------------ */

const NUMS = /\d[\d,]*(?:\.\d+)?/g;
const PLATE = /\b(K[A-Z]{2}\s?\d{3}[A-Z]|Z[A-Z]\s?\d{4})\b/;
const FUEL = /\b(super(?: petrol)?|petrol|diesel|pms|ago|kerosene|dpk|lpg)\b/i;

export const looksLikeCertificate = (t: string) =>
  /density/i.test(t) && /sul(ph|f)ur|flash ?point|water content/i.test(t);
export const looksLikeStatement = (t: string) =>
  /m-?pesa/i.test(t) && /paid in|completion time|receipt no/i.test(t);

const after = (text: string, label: RegExp): string => {
  for (const line of text.split("\n")) {
    const m = label.exec(line);
    const rest = m && line.slice(m.index + m[0].length);
    const v = rest?.replace(/^[\s:.#-]+/, "").split(/\t| {3,}/)[0];
    if (v?.trim()) return clean(v);
  }
  return "";
};

/** litres x price = amount, wherever the three stand on the line. */
function triple(nums: number[]): [number, number, number] | null {
  for (const q of nums)
    for (const r of nums)
      for (const t of nums)
        if (
          q >= 100 &&
          r >= 50 &&
          r <= 500 &&
          t > q &&
          Math.abs(q * r - t) <= Math.max(1, t * 0.002)
        )
          return [q, r, t];
  return null;
}

/** Printed deliveries, receipts, permits, certificates and statements. */
export function fromText(text: string, today: string): IntakeItem[] {
  const out: IntakeItem[] = [];
  if (looksLikeCertificate(text))
    return fromCertificates(parseCertificateText(text), today);
  if (looksLikeStatement(text)) {
    for (const t of parseMpesaLines(text.split("\n")).inflows)
      out.push(
        tidyItem(
          make("payment", {
            date: toDay(t.date),
            time: toTime(t.time),
            receipt: t.receipt,
            amount: toNumber(t.paidIn),
            payer: "",
            details: clean(t.details),
          }),
          today,
        ),
      );
    return out.filter((i) => i.fields.receipt && n(i.fields.amount) > 0);
  }
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const day = lines.map((l) => toDay(l)).find(Boolean) ?? "";
  const number_ = after(
    text,
    /\b(invoice|receipt|delivery note|d\/?note|loading order|order)\s*(no|number|#)\b\.?/i,
  ).split(" ")[0];
  const plate = PLATE.exec(text)?.[0] ?? "";
  if (
    /deliver|loading|offload|tanker|truck|depot|waybill/i.test(text) &&
    FUEL.test(text)
  )
    for (const line of lines) {
      const fuel = FUEL.exec(line)?.[0];
      const nums = (line.match(NUMS) || []).map((x) =>
        Number(x.replace(/,/g, "")),
      );
      if (!fuel || !nums.length) continue;
      const all = triple(nums);
      const litres =
        all?.[0] ??
        Number(
          /(\d[\d,]*(?:\.\d+)?)\s*(?:l|lt?rs?|litres?|liters?)\b/i
            .exec(line)?.[1]
            ?.replace(/,/g, "") ?? Math.max(...nums),
        );
      if (!(litres >= 500)) continue;
      out.push(
        tidyItem(
          make(
            "delivery",
            {
              date: day,
              time: "",
              fuel: clean(fuel),
              quantity: String(litres),
              rate: all ? String(all[1]) : "",
              total: all ? String(all[2]) : "",
              supplier: after(
                text,
                /\b(supplier|supplied by|from|seller|depot)\b\s*[:-]/i,
              ),
              truck: plate,
              driver: after(text, /\bdriver('?s)?( name)?\b\s*[:-]/i),
              invoiceNo: number_,
            },
            all ? [] : ["quantity"],
          ),
          today,
        ),
      );
    }
  if (out.length) return out;

  const permit = extractComplianceFieldsFromText(text);
  const known = isCatalogueDocType(permit.permitType);
  if (
    permit.permitType &&
    // A certificate of incorporation never runs out.
    (permit.expiryDate || neverExpires(permit.permitType)) &&
    (known || /licen[cs]e|permit|certificate/i.test(permit.permitType))
  )
    return [
      tidyItem(
        make(
          "permit",
          {
            name: permit.name || permit.permitType,
            issuer: permit.issuer || "",
            reference: permit.reference || "",
            issued: permit.issueDate || "",
            expires: permit.expiryDate || "",
          },
          permit.expiryDate ? ["expires"] : [],
          { permitType: permit.permitType },
        ),
        today,
      ),
    ];

  if (/receipt|invoice|cash sale|voucher/i.test(text)) {
    const totals = lines.filter(
      (l) =>
        /\b(grand total|total|amount (paid|due))\b/i.test(l) &&
        !/sub\s*-?total|vat|tax/i.test(l),
    );
    const last = totals[totals.length - 1]?.match(NUMS)?.pop();
    const vendor = lines.find(
      (l) =>
        /[a-z]{3}/i.test(l) &&
        !/^(cash sale|receipt|invoice|tax invoice)$/i.test(l),
    );
    if (last && vendor)
      out.push(
        tidyItem(
          make(
            "expense",
            {
              date: day,
              description: `Purchase from ${clean(vendor).slice(0, 60)}`,
              amount: toNumber(last),
              category: "",
              method: methodOf(
                /m-?pesa|cash|card|cheque|bank/i.exec(text)?.[0] ?? "",
              ),
              vendor: clean(vendor).slice(0, 60),
              reference: number_,
            },
            ["description", "amount"],
          ),
          today,
        ),
      );
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* What is saved already                                               */
/* ------------------------------------------------------------------ */

export interface SavedData {
  offloads: any[];
  expenses: any[];
  products: any[];
  payments: any[];
  clients: Record<string, any>;
  readings: any[];
  suppliers: any[];
  permits: any[];
  employees: any[];
  tests: any[];
  agreements: any[];
  /** The business as Settings has it. */
  company: Record<string, unknown>;
}

/** Where each of the business details is kept. */
export const COMPANY_FIELD: Record<string, string> = {
  name: "name",
  pin: "kraPin",
  registration: "registrationNo",
  vat: "vatRegNo",
  poBox: "poBox",
  street: "physicalAddress",
  town: "town",
  county: "county",
  phone: "contacts",
  email: "email",
};

/** The saved permit that this one renews: the same paper, for a later time. */
export function renewedBy(item: IntakeItem, permits: any[]): any | null {
  const f = item.fields;
  if (!f.expires) return null;
  const kind = docKind(f.name, item.extra?.permitType as string);
  // A station has one fire certificate, but a licence for each tanker.
  const plate = (s: string) =>
    /\bK[A-Z]{2}\s?\d{3}\s?[A-Z]\b/.exec(s)?.[0].replace(/\s/g, "") || "";
  return (
    permits
      .filter(
        (p) =>
          docKind(p.name, p.permitType) === kind &&
          plate(String(p.name || "")) === plate(f.name) &&
          p.expiryDate &&
          p.expiryDate < f.expires,
      )
      .sort((a, b) => b.expiryDate.localeCompare(a.expiryDate))[0] ?? null
  );
}

const near = (a: unknown, b: unknown, by = 0.01) =>
  Math.abs(Number(a) - Number(b)) <= by;
const fuelKey = (f: unknown) =>
  normalizeFuelType(String(f || "")) || clean(f).toLowerCase();

/** The saved record this entry repeats, if there is one. */
export function findSaved(item: IntakeItem, s: SavedData): any | null {
  const f = item.fields;
  switch (item.kind) {
    case "delivery":
      return (
        s.offloads.find(
          (o) =>
            fuelKey(o.fuelType) === fuelKey(f.fuel) &&
            near(o.quantity, f.quantity, 1) &&
            (o.date === f.date ||
              (f.invoiceNo && same(o.invoiceNo, f.invoiceNo))),
        ) ?? null
      );
    case "expense": {
      const words = (e: any) => ({
        date: String(e.date || ""),
        amount: Number(e.amount) || 0,
        description: String(e.description || ""),
        reference: String(e.reference || ""),
      });
      const mine = words(f);
      return (
        s.expenses.find(
          (e) =>
            sameExpense(words(e), mine) ||
            (near(e.amount, f.amount) &&
              e.date === f.date &&
              !!f.vendor &&
              clean(e.description)
                .toLowerCase()
                .includes(f.vendor.toLowerCase())),
        ) ?? null
      );
    }
    case "payment":
      return (
        s.payments.find(
          (p) =>
            same(p.transaction_ref, f.receipt) || same(p.receipt, f.receipt),
        ) ?? null
      );
    case "customerFuel": {
      const c = clientOf(s.clients, f.customer);
      return (
        c?.[1].rows?.find(
          (r: any) =>
            r.date === f.date &&
            near(Math.abs(Number(r.amount)), f.amount) &&
            (f.entry === "payment"
              ? r.reg === "PAYMENT"
              : same(r.reg, f.reg) && near(r.litres, f.litres)),
        ) ?? null
      );
    }
    case "tank":
      return (
        s.readings.find(
          (r) =>
            fuelKey(r.fuelType) === fuelKey(f.fuel) &&
            String(r.date).slice(0, 10) === f.date &&
            near(r.measuredLevel, f.litres, 0.5),
        ) ?? null
      );
    case "supplier":
      return s.suppliers.find((x) => same(x.name, f.name)) ?? null;
    case "agreement":
      return (
        s.agreements.find(
          (a) =>
            (f.reference && same(a.reference, f.reference)) ||
            (same(a.title, f.title) &&
              (a.startDate || "") === (f.starts || "")),
        ) ?? null
      );
    case "business":
      return Object.entries(COMPANY_FIELD).every(
        ([from, to]) => !f[from] || same(s.company[to], f[from]),
      )
        ? s.company
        : null;
    case "permit":
      return (
        s.permits.find(
          (p) =>
            (same(p.name, f.name) ||
              docKind(p.name, p.permitType) ===
                docKind(f.name, item.extra?.permitType as string)) &&
            (p.expiryDate || "") === (f.expires || "") &&
            (!f.issued || !p.issueDate || p.issueDate === f.issued),
        ) ?? null
      );
    case "employee":
      return (
        s.employees.find(
          (e) =>
            (f.employeeId && same(e.employee_id, f.employeeId)) ||
            same(`${e.first_name || ""}${e.last_name || ""}`, f.name),
        ) ?? null
      );
    case "quality":
      return (
        s.tests.find(
          (t) =>
            same(t.batchNumber, f.batch) &&
            t.date === f.date &&
            fuelKey(t.fuelType) === fuelKey(f.fuel),
        ) ?? null
      );
    case "product":
      // The product can exist; receiving more of it is not a repeat.
      return null;
  }
}

/** The saved customer with this name, however it was typed. */
export function clientOf(
  clients: Record<string, any>,
  name: string,
): [string, any] | null {
  return (
    Object.entries(clients || {}).find(
      ([k, c]) => same(k, name) || same(c?.deliveredTo, name),
    ) ?? null
  );
}

/** The product in stock this entry is about. */
export function productOf(products: any[], item: IntakeItem): any | null {
  const f = item.fields;
  return (
    (f.sku &&
      products.find((p) => same(p.sku, f.sku) || same(p.barcode, f.sku))) ||
    products.find((p) => same(p.name, f.name)) ||
    null
  );
}

/** "2 fuel deliveries, 1 expense" */
export function summary(items: IntakeItem[]): string {
  return (Object.keys(KINDS) as IntakeKind[])
    .map((k) => [k, items.filter((i) => i.kind === k).length] as const)
    .filter(([, c]) => c)
    .map(([k, c]) => `${c} ${c === 1 ? KINDS[k].one : KINDS[k].many}`)
    .join(", ");
}

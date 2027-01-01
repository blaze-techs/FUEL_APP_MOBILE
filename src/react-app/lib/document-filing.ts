/**
 * Which folder a document belongs in, by what it says.
 *
 * First what kind of paper it is and who or which month it is about:
 * "Delivery Notes/Rift Fuels", "Sales Reports/2026-12". A document like ones
 * that are already filed goes where those are, also after their folder was
 * renamed or they were moved. What fits no kind is put with the documents that
 * share its words.
 */
import type { IntakeItem, IntakeKind } from "@/react-app/lib/document-intake";

export const CATEGORY_TO_FOLDER: Record<string, string> = {
  "M-PESA Receipt": "M-PESA Receipts",
  Invoice: "Invoices",
  "Delivery Note": "Delivery Notes",
  Payroll: "Payroll",
  "Sales Report": "Sales Reports",
  "Expense Claim": "Expense Claims",
  Compliance: "Compliance",
  Inventory: "Inventory",
  "Fuel Document": "Fuel Documents",
  "Customer Fuel": "Customer Fuel",
  "Bank Statement": "Bank Statements",
  Legal: "Legal",
  Letter: "Letters",
  Report: "Reports",
  General: "General",
};

/** What the AI reader calls a document, as our category. */
const AI_TYPES: Record<string, string> = {
  delivery_note: "Delivery Note",
  invoice: "Invoice",
  receipt: "Expense Claim",
  mpesa: "M-PESA Receipt",
  bank_statement: "Bank Statement",
  payroll: "Payroll",
  sales_report: "Sales Report",
  stock: "Inventory",
  customer_account: "Customer Fuel",
  permit: "Compliance",
  fuel_certificate: "Fuel Document",
  contract: "Legal",
  letter: "Letter",
  report: "Report",
};

const KIND_TYPES: Record<IntakeKind, string> = {
  delivery: "Delivery Note",
  expense: "Expense Claim",
  product: "Inventory",
  customerFuel: "Customer Fuel",
  payment: "M-PESA Receipt",
  tank: "Inventory",
  supplier: "General",
  permit: "Compliance",
  agreement: "Legal",
  business: "Compliance",
  employee: "Payroll",
  quality: "Fuel Document",
};

/** Kept by month. The others are kept by who they are from or for. */
const BY_MONTH = new Set([
  "M-PESA Receipt",
  "Bank Statement",
  "Payroll",
  "Sales Report",
  "Inventory",
  "Report",
]);

/** What the AI reader says about the document as a whole. */
export interface About {
  type: string;
  title: string;
  party: string;
  date: string;
  words: string[];
}

export interface Facts {
  category: string;
  /** The company or person it is about. */
  party: string;
  /** YYYY-MM */
  month: string;
  words: string[];
  /** One line for the list. */
  summary: string;
}

/** A filed document, as much of it as is needed here. */
export interface Filed {
  id: string;
  category: string;
  tags: string[];
  folderPath?: string;
}

const clean = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
/** "RIFT FUELS (K) LTD." and "Rift Fuels Limited" are one company. */
export const partyKey = (s: string) =>
  clean(s)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(
      /\b(ltd|limited|plc|llp|inc|company|co|enterprises?|holdings|kenya|the|ms|m s)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
const folderName = (s: string) => {
  const t = clean(s)
    .replace(/[\\/]+/g, " ")
    .slice(0, 40)
    .trim();
  return t === t.toUpperCase() && /[A-Z]{4}/.test(t)
    ? t.toLowerCase().replace(/(^|[\s(-])\p{L}/gu, (c) => c.toUpperCase())
    : t;
};

const STOP = new Set(
  "this that with from have will your been were their there which shall would should could other than then them they what when where date time page total amount number name phone email address station fuel petrol kenya nairobi signed signature thank dear sincerely regards please each such into upon under over also only more most some about after before between during against within and the for are was not you our all any has had its may can".split(
    " ",
  ),
);

/** The words a document is about, most used first. */
export function keyWords(text: string, most = 20): string[] {
  const count = new Map<string, number>();
  for (const w of text.toLowerCase().match(/\p{L}{4,}/gu) || []) {
    if (STOP.has(w)) continue;
    const one = w.length > 5 && w.endsWith("s") ? w.slice(0, -1) : w;
    count.set(one, (count.get(one) || 0) + 1);
  }
  return [...count]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, most)
    .map(([w]) => w);
}

// Each find counts, up to three times. Words alone prove little, so the
// phrases that only stand on one kind of paper weigh more.
const SIGNS: Array<[string, number, RegExp]> = [
  [
    "M-PESA Receipt",
    4,
    /\bm-?pesa\b.{0,40}\b(confirmed|statement|receipt)|\b(paid in|completion time)\b|\bconfirmed\.\s*(you have received|ksh)/gi,
  ],
  ["M-PESA Receipt", 1, /\bm-?pesa\b|\bpaybill\b|\btill number\b/gi],
  [
    "Bank Statement",
    4,
    /\bbank statement\b|\bstatement of account\b|\b(opening|closing) balance\b.{0,80}\b(debit|credit)\b|\bdebit\b.{0,20}\bcredit\b.{0,20}\bbalance\b/gi,
  ],
  [
    "Invoice",
    4,
    /\b(tax|proforma|commercial) invoice\b|\binvoice (no|number|date|to)\b|\bbill to\b/gi,
  ],
  [
    "Invoice",
    2,
    /\binvoice\b|\bquotation\b|\b(amount|balance|total) due\b|\bsub-?total\b/gi,
  ],
  [
    "Delivery Note",
    5,
    /\bdelivery note\b|\bwaybill\b|\bloading (order|note)\b|\bgoods received note\b|\bconsignment\b/gi,
  ],
  [
    "Delivery Note",
    2,
    /\b(delivered|dispatched|offload\w*|truck reg\w*|compartment|seal no)\b/gi,
  ],
  [
    "Payroll",
    4,
    /\bpay ?slip\b|\bpayroll\b|\b(gross|net|basic) (pay|salary)\b/gi,
  ],
  [
    "Payroll",
    2,
    /\b(nssf|nhif|shif|paye|housing levy|salary|salaries|wages)\b/gi,
  ],
  [
    "Sales Report",
    4,
    /\b(sales|shift|day|night) report\b|\bdaily sales\b|\b(top|bottom|opening|closing) (reading|meter)s?\b|\bnozzle\b/gi,
  ],
  ["Sales Report", 1, /\b(shift|pump|litres sold|total sales)\b/gi],
  [
    "Expense Claim",
    4,
    /\bpetty cash\b|\bexpense (claim|report|sheet)\b|\bcash sale\b|\bpayment voucher\b|\breimburse\w*/gi,
  ],
  ["Expense Claim", 2, /\b(official )?receipt\b|\bexpenses?\b|\bvoucher\b/gi],
  [
    "Compliance",
    4,
    /\b(business|trade|retail|import|petroleum) (permit|licen[cs]e)\b|\blicen[cs]e (no|number)\b|\bcertificate of (registration|incorporation|compliance|insurance|calibration)\b|\btax compliance\b|\binsurance policy\b/gi,
  ],
  [
    "Compliance",
    2,
    /\b(permit|licen[cs]e|nema|epra|kebs|osha|expiry|valid until|inspection|insurance)\b/gi,
  ],
  [
    "Inventory",
    4,
    /\bstock (take|count|sheet|list|card)\b|\b(opening|closing) stock\b|\bdip ?stick\b|\bdip readings?\b|\breorder\b/gi,
  ],
  ["Inventory", 1, /\b(stock|inventory|tank|sku)\b/gi],
  [
    "Fuel Document",
    5,
    /\bcertificate of (quality|analysis)\b|\bflash ?point\b|\bsul(ph|f)ur content\b|\bdensity (at|@)/gi,
  ],
  ["Fuel Document", 1, /\b(density|octane|batch no)\b/gi],
  [
    "Customer Fuel",
    4,
    /\bfuel (account|statement)\b|\bcustomer statement\b|\bcredit (account|customer)s?\b/gi,
  ],
  [
    "Legal",
    4,
    /\b(agreement|contract|lease|memorandum of understanding|non-?disclosure|power of attorney|affidavit)\b.{0,60}\b(between|party|parties|dated|made)\b|\bterms and conditions\b|\bhereinafter\b/gi,
  ],
  [
    "Legal",
    2,
    /\b(agreement|contract|lease|clause|party|parties|lessor|lessee|tenant|landlord)\b/gi,
  ],
  [
    "Letter",
    3,
    /\bdear (sir|madam|mr|mrs|ms|customer|team)\b|\byours (faithfully|sincerely)\b|^\s*(ref|re|subject)\s*:/gim,
  ],
  [
    "Report",
    3,
    /\b(annual|monthly|quarterly|weekly|audit|performance|progress|incident|inspection) report\b|\bexecutive summary\b/gi,
  ],
];

const sureOf = (words: string) => {
  const score = new Map<string, number>();
  for (const [category, weight, re] of SIGNS) {
    const hits = Math.min(3, (words.match(re) || []).length);
    if (hits) score.set(category, (score.get(category) || 0) + hits * weight);
  }
  return score;
};

/** The kind of paper by its printed words, and by its name where those fail. */
export function categoryOfText(text: string, fileName = ""): string {
  const score = sureOf(text.slice(0, 60_000));
  const name = fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[_\-.]+/g, " ");
  for (const [c, n] of sureOf(name)) score.set(c, (score.get(c) || 0) + n);
  const best = [...score].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 ? best[0] : "General";
}

const most = <T>(list: T[]): T | undefined => {
  const n = new Map<T, number>();
  list.forEach((x) => n.set(x, (n.get(x) || 0) + 1));
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
};

const LABELS: Record<string, RegExp> = {
  "Delivery Note":
    /^\W*(?:supplier|supplied by|from|consignor|seller)\W+(.+)$/im,
  Invoice:
    /^\W*(?:supplier|from|seller|vendor|bill(?:ed)? to|invoice to|customer)\W+(.+)$/im,
  "Customer Fuel": /^\W*(?:customer|account name|delivered to|name)\W+(.+)$/im,
  Compliance: /^\W*(?:issued by|issuing authority|authority|insurer)\W+(.+)$/im,
  "Fuel Document": /^\W*(?:supplier|client|terminal|depot)\W+(.+)$/im,
  "Expense Claim": /^\W*(?:paid to|vendor|payee|received from)\W+(.+)$/im,
};
const COMPANY =
  /\b[\p{Lu}][\p{L}&.']+(?: [\p{Lu}&][\p{L}&.']*){0,4} (?:Ltd|LTD|Limited|LIMITED|PLC|Plc|LLP|Company|COMPANY|Enterprises|ENTERPRISES|Authority|AUTHORITY|County|COUNTY)\b/u;

function partyIn(text: string, category: string): string {
  const head = text.slice(0, 6000);
  const labelled = LABELS[category]?.exec(head)?.[1];
  const name = labelled
    ? labelled.split(/\t| {3,}|,|;/)[0]
    : COMPANY.exec(head)?.[0] || "";
  return /\p{L}{3}/u.test(name) && name.length <= 60 ? clean(name) : "";
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** The month a text is about: the date it names most. */
export function monthIn(text: string): string {
  const found: string[] = [];
  const add = (y: string, m: number) => {
    const year = y.length === 2 ? `20${y}` : y;
    if (m >= 1 && m <= 12 && Number(year) >= 2000 && Number(year) <= 2100)
      found.push(`${year}-${String(m).padStart(2, "0")}`);
  };
  const t = text.slice(0, 60_000);
  for (const m of t.matchAll(/\b(20\d{2})-(\d{2})(?:-\d{2})?\b/g))
    add(m[1], Number(m[2]));
  // The day comes first in Kenya.
  for (const m of t.matchAll(/\b\d{1,2}[/.](\d{1,2})[/.](20\d{2}|\d{2})\b/g))
    add(m[2], Number(m[1]));
  for (const m of t.matchAll(
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(20\d{2})\b/gi,
  ))
    add(m[2], MONTHS.indexOf(m[1].toLowerCase()) + 1);
  return most(found) || "";
}

const PARTY_FIELD: Partial<Record<IntakeKind, string>> = {
  delivery: "supplier",
  expense: "vendor",
  customerFuel: "customer",
  permit: "issuer",
  quality: "supplier",
  supplier: "name",
};

/** What is known of a document, from whatever could be read of it. */
export function factsOf(src: {
  name: string;
  text?: string;
  about?: About | null;
  items?: IntakeItem[];
  sales?: boolean;
  statement?: boolean;
  certificate?: boolean;
  /** Said when the document itself has no date. */
  uploaded: string;
  /** Names of the station itself: never who a document is from. */
  own?: string[];
}): Facts {
  const text = src.text || "";
  const items = src.items || [];
  const kind = most(items.map((i) => i.kind));
  const byText = categoryOfText(text, src.name);
  const category =
    AI_TYPES[src.about?.type || ""] ||
    (src.sales
      ? "Sales Report"
      : src.statement
        ? "M-PESA Receipt"
        : src.certificate
          ? "Fuel Document"
          : // An invoice that lists a delivery is still an invoice.
            byText !== "General"
            ? byText
            : kind
              ? KIND_TYPES[kind]
              : "General");

  const own = new Set((src.own || []).map(partyKey).filter(Boolean));
  const other = (s?: string) => (s && !own.has(partyKey(s)) ? clean(s) : "");
  const field = kind && PARTY_FIELD[kind];
  const party =
    other(
      field
        ? most(
            items
              .filter((i) => i.kind === kind)
              .map((i) => i.fields[field])
              .filter(Boolean),
          )
        : "",
    ) ||
    other(src.about?.party) ||
    other(partyIn(text, category));

  const dates = items.map((i) => i.fields.date).filter(Boolean);
  const month =
    /^\d{4}-\d{2}/.exec(src.about?.date || "")?.[0] ||
    most(dates.map((d) => d.slice(0, 7))) ||
    monthIn(`${text}\n${src.name}`) ||
    src.uploaded.slice(0, 7);

  const words = src.about?.words.length
    ? [
        ...new Set([
          ...src.about.words.flatMap((w) => keyWords(w)),
          ...keyWords(text, 12),
        ]),
      ].slice(0, 20)
    : keyWords(
        text ||
          src.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_\-.\d]+/g, " "),
      );
  return {
    category,
    party: party === clean(src.name) ? "" : party,
    month,
    words,
    summary: clean(src.about?.title) || "",
  };
}

const TAG = { party: "party:", month: "month:", word: "~" };
/** Kept with the document, so that later ones can find it. */
export const tagsOf = (f: Facts): string[] => [
  ...(partyKey(f.party) ? [TAG.party + partyKey(f.party)] : []),
  ...(f.month ? [TAG.month + f.month] : []),
  ...f.words.map((w) => TAG.word + w),
];
/** Tags that a person should see. */
export const shownTags = (tags: string[]) =>
  tags.filter((t) => !/^(party:|month:|~)/.test(t));
const wordsOf = (tags: string[]) =>
  tags.filter((t) => t.startsWith(TAG.word)).map((t) => t.slice(1));

/** How alike two documents are, 0 to 1. Words that many share count less. */
export function likeness(
  a: string[],
  b: string[],
  rarity: (w: string) => number = () => 1,
): number {
  if (a.length < 3 || b.length < 3) return 0;
  const other = new Set(b);
  const sum = (list: string[]) => list.reduce((s, w) => s + rarity(w), 0);
  const shared = sum(a.filter((w) => other.has(w)));
  return shared / Math.min(sum(a), sum(b));
}

export interface Place {
  folder: string;
  /** Like documents that were still loose, to go along into the folder. */
  along: string[];
}

/** Where the document goes, given what is filed already. */
export function placeFor(
  f: Facts,
  filed: Filed[],
  folders: string[] = [],
): Place {
  const here = (folder: string): Place => ({ folder, along: [] });
  const all = new Set([...folders, ...filed.map((d) => d.folderPath || "")]);
  const same = filed.filter((d) => d.category === f.category && d.folderPath);
  const usual = CATEGORY_TO_FOLDER[f.category] || "General";
  const top = (p: string) => p.split("/")[0];

  if (f.category !== "General") {
    // The folder of this kind, whatever it is called by now.
    const root = [...all].some((p) => top(p) === usual)
      ? usual
      : most(same.map((d) => top(d.folderPath!))) || usual;
    const key = BY_MONTH.has(f.category) ? "" : partyKey(f.party);
    const tag = key
      ? TAG.party + key
      : BY_MONTH.has(f.category) && f.month
        ? TAG.month + f.month
        : "";
    if (!tag) return here(root);
    // Where the ones from the same company, or of the same month, are.
    const beside = most(
      same.filter((d) => d.tags.includes(tag)).map((d) => d.folderPath!),
    );
    if (beside && beside !== root) return here(beside);
    const named = [...all].find(
      (p) =>
        p.startsWith(`${root}/`) &&
        (key
          ? partyKey(p.split("/").pop()!) === key
          : p.split("/").pop() === f.month),
    );
    return here(named || `${root}/${key ? folderName(f.party) : f.month}`);
  }

  const known = filed.map((d) => wordsOf(d.tags));
  const times = new Map<string, number>();
  known.forEach((ws) =>
    ws.forEach((w) => times.set(w, (times.get(w) || 0) + 1)),
  );
  const rarity = (w: string) =>
    Math.log(1 + (filed.length + 1) / (1 + (times.get(w) || 0)));
  const like = filed
    .map((d, i) => ({ d, n: likeness(f.words, known[i], rarity) }))
    .filter((x) => x.n >= 0.45)
    .sort((a, b) => b.n - a.n);
  const near = like.find((x) => x.d.folderPath && x.d.folderPath !== "General");
  if (near) return here(near.d.folderPath!);
  if (like.length) {
    // The second of its sort: both go into a folder of their own.
    const other = new Set(wordsOf(like[0].d.tags));
    const name = f.words
      .filter((w) => other.has(w))
      .slice(0, 2)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(" ");
    return {
      folder: `General/${name}`,
      along: like.map((x) => x.d.id),
    };
  }
  return here("General");
}

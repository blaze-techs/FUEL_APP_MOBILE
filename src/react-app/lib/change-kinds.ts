/**
 * What somebody outside the main app may ask to change. Nothing here changes
 * a record: a request waits until the station approves it in the main app, and
 * when nobody does in time it has no effect.
 *
 * Imports only files that have none, because the server checks requests with
 * it too.
 */
import { unclear } from "./expense-check.js";

export type ChangeKind =
  | "shift"
  | "expense"
  | "payment"
  | "fuel"
  | "tank"
  | "price"
  | "repair"
  | "leave"
  | "contact"
  | "note";

export interface ChangeField {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "long" | "choice";
  /** Filled from the station's own records. */
  from?: "fuels" | "customers" | "categories";
  options?: string[];
  optional?: boolean;
}
export interface ChangeRule {
  label: string;
  /** Sections of the main app it belongs to; one of them must be open to the person. */
  tabs: string[];
  fields: ChangeField[];
}
const money = (label: string, key = "amount"): ChangeField => ({
  key,
  label,
  type: "number",
});

export const CHANGE_RULES: Record<ChangeKind, ChangeRule> = {
  shift: {
    label: "I came in or went home",
    tabs: ["shifts", "team"],
    fields: [
      {
        key: "what",
        label: "What",
        type: "choice",
        options: ["I came in", "I went home"],
      },
    ],
  },
  expense: {
    label: "Money spent",
    tabs: ["expenses"],
    fields: [
      { key: "category", label: "For", type: "choice", from: "categories" },
      { key: "description", label: "What was bought", type: "text" },
      money("Amount"),
      {
        key: "method",
        label: "Paid with",
        type: "choice",
        options: ["Cash", "M-PESA", "Bank", "Card"],
      },
      { key: "date", label: "Day", type: "date" },
    ],
  },
  payment: {
    label: "A customer paid",
    tabs: ["credit"],
    fields: [
      { key: "customer", label: "Customer", type: "choice", from: "customers" },
      money("Amount"),
      {
        key: "method",
        label: "Paid with",
        type: "choice",
        options: ["Cash", "M-PESA", "Bank", "Card"],
      },
      {
        key: "code",
        label: "M-PESA or bank code",
        type: "text",
        optional: true,
      },
    ],
  },
  fuel: {
    label: "Fuel taken on credit",
    tabs: ["credit"],
    fields: [
      { key: "customer", label: "Customer", type: "choice", from: "customers" },
      { key: "fuel", label: "Fuel", type: "choice", from: "fuels" },
      { key: "litres", label: "Litres", type: "number" },
      money("Amount"),
      { key: "vehicle", label: "Vehicle", type: "text", optional: true },
    ],
  },
  tank: {
    label: "Tank measured",
    tabs: ["inventory"],
    fields: [
      { key: "fuel", label: "Fuel", type: "choice", from: "fuels" },
      { key: "litres", label: "Litres in the tank", type: "number" },
      {
        key: "water",
        label: "Water at the bottom (mm)",
        type: "number",
        optional: true,
      },
    ],
  },
  price: {
    label: "New price",
    tabs: ["fueltypes"],
    fields: [
      { key: "fuel", label: "Fuel", type: "choice", from: "fuels" },
      money("Price a litre", "price"),
      { key: "why", label: "Why", type: "text", optional: true },
    ],
  },
  repair: {
    label: "Something is broken",
    tabs: ["maintenance", "inventory", "pos", "dashboard"],
    fields: [
      { key: "what", label: "What", type: "text" },
      { key: "problem", label: "What is wrong", type: "long" },
      {
        key: "priority",
        label: "How urgent",
        type: "choice",
        options: ["Can wait", "This week", "Today", "Dangerous"],
      },
    ],
  },
  leave: {
    label: "Days off",
    tabs: ["shifts", "team"],
    fields: [
      { key: "from", label: "First day", type: "date" },
      { key: "to", label: "Last day", type: "date" },
      { key: "why", label: "Why", type: "text", optional: true },
    ],
  },
  contact: {
    label: "New phone or email",
    tabs: ["partner"],
    fields: [
      { key: "phone", label: "Phone", type: "text", optional: true },
      { key: "email", label: "Email", type: "text", optional: true },
    ],
  },
  note: {
    label: "Anything else",
    tabs: ["*"],
    fields: [{ key: "text", label: "What should change", type: "long" }],
  },
};

/** What a person with these sections may ask for. */
export const kindsFor = (tabs: string[]): ChangeKind[] =>
  (Object.keys(CHANGE_RULES) as ChangeKind[]).filter((k) =>
    CHANGE_RULES[k].tabs.some((t) => t === "*" || tabs.includes(t)),
  );

export type ChangeStatus = "waiting" | "approved" | "refused" | "expired";
export interface ChangeRequest {
  id: string;
  kind: ChangeKind;
  data: Record<string, string | number>;
  /** Who asked, and from where. */
  name: string;
  from: "access" | "partner";
  /** The sign-in name, shared link or partner link it came from. */
  by: string;
  /** For a partner: the account the page is about. */
  about?: { kind: string; id: string };
  at: string;
  /** Without an answer by then it has no effect. */
  until: string;
  status: "waiting" | "approved" | "refused";
  answeredAt?: string;
  answeredBy?: string;
  answer?: string;
}

export const WAIT_CHOICES = [5, 10, 30, 60, 240, 1440];
export const DEFAULT_WAIT = 30;
export const waitMinutes = (settings: unknown): number => {
  const n = Number((settings as { minutes?: unknown } | null)?.minutes);
  return WAIT_CHOICES.includes(n) ? n : DEFAULT_WAIT;
};
export const waitText = (m: number) =>
  m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`;

export const statusOf = (
  r: Pick<ChangeRequest, "status" | "until">,
  now = Date.now(),
): ChangeStatus =>
  r.status === "waiting" && Date.parse(r.until) <= now ? "expired" : r.status;

export const STATUS_TEXT: Record<ChangeStatus, string> = {
  waiting: "Waiting for the station",
  approved: "Approved and written down",
  refused: "Not accepted",
  expired: "No answer in time, nothing was changed",
};

/** The values that may be kept, or why not. */
export function checkChange(
  kind: unknown,
  given: unknown,
): { kind: ChangeKind; data: ChangeRequest["data"] } | { error: string } {
  const k = String(kind) as ChangeKind;
  if (!Object.prototype.hasOwnProperty.call(CHANGE_RULES, k))
    return { error: "This cannot be asked for." };
  const src = (given && typeof given === "object" ? given : {}) as Record<
    string,
    unknown
  >;
  const data: ChangeRequest["data"] = {};
  for (const f of CHANGE_RULES[k].fields) {
    const raw = String(src[f.key] ?? "").trim();
    if (!raw) {
      if (f.optional) continue;
      return { error: `Fill in "${f.label}".` };
    }
    if (f.type === "number") {
      const n = Number(raw.replace(/[,\s]/g, ""));
      const least = f.key === "water" || f.key === "litres" ? 0 : 0.01;
      if (!Number.isFinite(n) || n < least || n > 1e9)
        return { error: `"${f.label}" is not a right number.` };
      data[f.key] = Math.round(n * 100) / 100;
    } else if (f.type === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw)))
        return { error: `"${f.label}" is not a day.` };
      data[f.key] = raw;
    } else if (f.options && !f.options.includes(raw))
      return { error: `Choose "${f.label}" from the list.` };
    else data[f.key] = raw.slice(0, f.type === "long" ? 1000 : 200);
  }
  if (k === "expense") {
    const why = unclear(data.description);
    if (why) return { error: why };
  }
  if (k === "leave" && String(data.to) < String(data.from))
    return { error: "The last day is before the first." };
  if (k === "contact" && !data.phone && !data.email)
    return { error: "Fill in the phone or the email." };
  return { kind: k, data };
}

/**
 * The station's own rules: when something happens, or at a time, do something.
 *
 * They run in the app on any device of the station that is open. A change is
 * seen on the device where it is made, so a rule runs once for it. A rule with
 * a time writes down the day it ran, so a second device does not repeat it.
 */
import type { Activity } from "@/react-app/lib/activity-log";

export const RULES_KEY = "automation_rules";
export const RUNS_KEY = "automation_runs";

export type When =
  | {
      kind: "change";
      tab: string;
      action: "any" | Activity["action"];
      /** Only when the text holds this word. */
      word?: string;
    }
  | { kind: "time"; days: number[]; at: string };
export type Then =
  | { kind: "show"; text: string }
  | {
      kind: "send";
      channel: "sms" | "whatsapp" | "email";
      to: string;
      text: string;
    }
  | { kind: "hook"; hookId: string };
export interface Rule {
  id: string;
  name: string;
  on: boolean;
  when: When;
  then: Then;
}
export interface Run {
  id: string;
  ruleId: string;
  name: string;
  at: string;
  ok: boolean;
  text: string;
  /** The day of a timed rule, so that it runs once. */
  day?: string;
}

export const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Messages cost money, and a wrong rule must not send hundreds. */
export const MOST_AN_HOUR = 20;
/** A timed rule still runs when the app is opened this much later. */
const LATE_HOURS = 6;

export function readRules(v: unknown): Rule[] {
  return (Array.isArray(v) ? v : []).filter(
    (r) => r && r.id && r.when?.kind && r.then?.kind,
  );
}

export function matches(r: Rule, a: Activity): boolean {
  if (!r.on || r.when.kind !== "change") return false;
  const word = r.when.word?.trim().toLowerCase();
  return (
    (r.when.tab === "*" || r.when.tab === a.tab) &&
    (r.when.action === "any" || r.when.action === a.action) &&
    (!word || `${a.what} ${a.details || ""}`.toLowerCase().includes(word))
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The day for which a timed rule is due now, or null. */
export function dueDay(r: Rule, runs: Run[], now = new Date()): string | null {
  if (!r.on || r.when.kind !== "time") return null;
  const [h, m] = r.when.at.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  // Yesterday as well: a rule for 23:30 can be late.
  for (const back of [0, 1]) {
    const t = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - back,
      h,
      m,
    );
    const late = now.getTime() - t.getTime();
    if (late < 0 || late > LATE_HOURS * 3_600_000) continue;
    if (!r.when.days.includes(t.getDay())) continue;
    const day = dayOf(t);
    return runs.some((x) => x.ruleId === r.id && x.day === day) ? null : day;
  }
  return null;
}

export const tooMany = (r: Rule, runs: Run[], now = Date.now()) =>
  runs.filter(
    (x) => x.ruleId === r.id && now - new Date(x.at).getTime() < 3_600_000,
  ).length >= MOST_AN_HOUR;

export type Words = Record<
  "station" | "what" | "details" | "who" | "time" | "date" | "alerts",
  string
>;
export const WORDS: Array<[keyof Words, string]> = [
  ["what", "What happened"],
  ["details", "What changed in it"],
  ["who", "Who did it"],
  ["station", "The station"],
  ["date", "The date"],
  ["time", "The time"],
  ["alerts", "Everything that needs attention now"],
];
export const fill = (text: string, w: Partial<Words>) =>
  text
    .replace(/\{(\w+)\}/g, (all, k: string) =>
      k in w ? (w[k as keyof Words] ?? "") : all,
    )
    .replace(/[ \t]+/g, " ")
    .trim();

/** What is missing in a rule, or nothing. */
export function wrongRule(r: Rule): string | null {
  if (!r.name.trim()) return "Give the rule a name.";
  if (r.when.kind === "time") {
    if (!/^\d{2}:\d{2}$/.test(r.when.at)) return "Choose a time.";
    if (!r.when.days.length) return "Choose at least one day.";
  }
  if (r.then.kind === "hook") return r.then.hookId ? null : "Choose a webhook.";
  if (!r.then.text.trim()) return "Write the text.";
  if (r.then.kind === "send") {
    const to = r.then.to.trim();
    if (
      r.then.channel === "email"
        ? !/^\S+@\S+\.\S+$/.test(to)
        : to.replace(/\D/g, "").length < 9
    )
      return r.then.channel === "email"
        ? "Write an email address to send it to."
        : "Write a phone number to send it to.";
  }
  return null;
}

/** "When an expense is added, show a note" */
export function inWords(r: Rule, areas: Array<[string, string]>): string {
  const area =
    r.when.kind === "change"
      ? r.when.tab === "*"
        ? "anything"
        : areas.find(([id]) => id === (r.when as { tab: string }).tab)?.[1] ||
          r.when.tab
      : "";
  const when =
    r.when.kind === "time"
      ? `${r.when.days.length === 7 ? "Every day" : r.when.days.map((d) => DAYS[d]).join(", ")} at ${r.when.at}`
      : `When ${area === "anything" ? "anything" : `something in ${area}`} is ${r.when.action === "any" ? "added, changed or deleted" : r.when.action}${r.when.word ? ` and it says “${r.when.word}”` : ""}`;
  const then =
    r.then.kind === "show"
      ? "show a note"
      : r.then.kind === "hook"
        ? "tell another system"
        : `send ${r.then.channel === "sms" ? "an SMS" : r.then.channel === "email" ? "an email" : "a WhatsApp message"} to ${r.then.to}`;
  return `${when}: ${then}.`;
}

export const IDEAS: Array<Omit<Rule, "id">> = [
  {
    name: "What needs attention, every evening",
    on: true,
    when: { kind: "time", days: [0, 1, 2, 3, 4, 5, 6], at: "18:30" },
    then: { kind: "show", text: "{alerts}" },
  },
  {
    name: "A price was changed",
    on: true,
    when: {
      kind: "change",
      tab: "fueltypes",
      action: "changed",
      word: "price",
    },
    then: { kind: "show", text: "{who} changed a price: {what}. {details}" },
  },
  {
    name: "Something was deleted",
    on: true,
    when: { kind: "change", tab: "*", action: "deleted" },
    then: { kind: "show", text: "{who} deleted {what} at {time}" },
  },
  {
    name: "A new expense",
    on: true,
    when: { kind: "change", tab: "expenses", action: "added" },
    then: { kind: "show", text: "{who} added {what}" },
  },
  {
    name: "A fuel delivery came in",
    on: true,
    when: { kind: "change", tab: "offloading", action: "added" },
    then: { kind: "show", text: "{what} was recorded by {who}" },
  },
];

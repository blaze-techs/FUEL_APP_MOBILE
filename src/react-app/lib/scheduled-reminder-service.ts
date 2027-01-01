/**
 * Debt reminders that come back on a schedule.
 *
 * A browser cannot send a WhatsApp message by itself, so a reminder becomes
 * DUE and waits on the screen until someone sends it. It used to be checked in
 * its exact minute only, so a reminder was missed when the page was closed,
 * and one saved without a minute came back every minute of the hour.
 */
export const SCHEDULED_REMINDERS_KEY = "scheduled_debt_reminders";

export type ReminderMethod = "whatsapp" | "email" | "sms";

export interface ScheduledReminder {
  id: string;
  customerName: string;
  /** Used only when the customer has no account or statement. */
  amount: number;
  currency: string;
  /** Phone (WhatsApp, SMS) or email address. */
  contact: string;
  method: ReminderMethod;
  /** May hold {{name}}, {{amount}} and {{currency}}. */
  messageFormat: string;
  minute: number | null;
  hour: number | null;
  /** 1-31; the last day in shorter months. Empty: every day. */
  dayOfMonth: number | null;
  /** 0 is Sunday. */
  weekday?: number | null;
  month: number | null;
  recurring: boolean;
  enabled: boolean;
  createdAt: number;
  lastFiredAt: number | null;
  nextFireAt: number | null;
}

/** The first time after `from` that a reminder is due. */
export function nextTime(
  r: Pick<
    ScheduledReminder,
    "minute" | "hour" | "dayOfMonth" | "weekday" | "month"
  >,
  from: number,
): number | null {
  const day = new Date(from);
  day.setHours(0, 0, 0, 0);
  for (let i = 0; i < 800; i++) {
    const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
    const at = new Date(day);
    at.setHours(r.hour ?? 9, r.minute ?? 0, 0, 0);
    if (
      at.getTime() > from &&
      (r.month == null || r.month === day.getMonth() + 1) &&
      (r.dayOfMonth == null ||
        Math.min(r.dayOfMonth, last) === day.getDate()) &&
      (r.weekday == null || r.weekday === day.getDay())
    )
      return at.getTime();
    day.setDate(day.getDate() + 1);
  }
  return null;
}

/** When a saved reminder is due next, also for those from older versions. */
export const dueAt = (r: ScheduledReminder): number | null =>
  r.enabled ? nextTime(r, r.lastFiredAt ?? r.createdAt) : null;

export const isDue = (r: ScheduledReminder, now = Date.now()): boolean => {
  const at = dueAt(r);
  return at !== null && at <= now;
};

/** The reminder after it was sent: the next one, or off when it was for once. */
export const sent = (
  r: ScheduledReminder,
  now = Date.now(),
): ScheduledReminder => ({
  ...r,
  lastFiredAt: now,
  enabled: r.recurring,
  nextFireAt: r.recurring ? nextTime(r, now) : null,
});

export function formatReminderMessage(
  template: string,
  ctx: { name: string; amount: number; currency: string },
): string {
  return template
    .replace(/\{\{name\}\}/g, ctx.name)
    .replace(
      /\{\{amount\}\}/g,
      ctx.amount.toLocaleString("en", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    )
    .replace(/\{\{currency\}\}/g, ctx.currency);
}

export const REMINDER_TEXT =
  "Dear {{name}}, this is a reminder that {{currency}} {{amount}} for fuel supplied remains unpaid. Kindly settle the amount. Thank you.";

/** When to remind, in the words of the forms. */
export type Every = "day" | "week" | "month" | "once";
export function planReminder(
  p: {
    name: string;
    contact: string;
    method: ReminderMethod;
    currency: string;
    amount?: number;
    message?: string;
    every: Every;
    /** "HH:MM" */
    time: string;
    dayOfMonth?: number;
    weekday?: number;
    /** "YYYY-MM-DD", for once. */
    date?: string;
  },
  now = Date.now(),
): ScheduledReminder {
  const [hour, minute] = p.time.split(":").map(Number);
  const once = p.every === "once" ? (p.date || "").split("-").map(Number) : [];
  const at = {
    hour: hour || 0,
    minute: minute || 0,
    weekday: p.every === "week" ? (p.weekday ?? 1) : null,
    dayOfMonth:
      p.every === "month"
        ? Math.min(31, Math.max(1, Math.round(p.dayOfMonth || 1)))
        : (once[2] ?? null),
    month: once[1] ?? null,
  };
  return {
    ...at,
    id: `reminder_${now}_${Math.random().toString(36).slice(2, 8)}`,
    customerName: p.name.trim(),
    amount: p.amount || 0,
    currency: p.currency,
    contact: p.contact.trim(),
    method: p.method,
    messageFormat: p.message || REMINDER_TEXT,
    recurring: p.every !== "once",
    enabled: true,
    createdAt: now,
    lastFiredAt: null,
    nextFireAt: nextTime(at, now),
  };
}

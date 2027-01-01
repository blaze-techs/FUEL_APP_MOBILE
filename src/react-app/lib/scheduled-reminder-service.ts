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

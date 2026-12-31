/**
 * Local-calendar date helpers.
 *
 * `new Date().toISOString().slice(0, 10)` returns the UTC date, which is the
 * previous day between local midnight and the UTC offset (00:00-03:00 in
 * Kenya). For anything a user thinks of as "today" (sales, shifts, deliveries,
 * reports, expiry dates) use these helpers instead.
 */

/** Format a Date as YYYY-MM-DD using the device's local calendar. */
export function localDateISO(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Today's date as YYYY-MM-DD in the device's local calendar. */
export function todayLocalISO(): string {
  return localDateISO();
}

/**
 * History key of the shift that immediately precedes `date`/`shift`
 * (Day -> same date Night of the previous day; Night -> same date Day).
 *
 * Pure calendar arithmetic on the Y-M-D parts. The previous implementation
 * parsed the date as LOCAL midnight and then used UTC getters/setters, which
 * subtracted two days in any timezone ahead of UTC (e.g. Africa/Nairobi), so
 * shift continuity looked up the wrong record.
 */
export function previousShiftKey(date: string, shift: string): string {
  if (String(shift).toLowerCase() === "night") return `${date}_Day`;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date));
  if (!m) return `${date}_Night`;
  const prev = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1),
  );
  return `${prev.toISOString().slice(0, 10)}_Night`;
}

/**
 * The shift a sale belongs to. Day runs 06:00-14:00 and Night from 14:00 to
 * 06:00, so a sale after midnight belongs to the PREVIOUS date's night shift:
 * the one whose pump meters are read at the end of it.
 */
export function shiftForTime(at: Date): {
  date: string;
  shift: "Day" | "Night";
} {
  const hour = at.getHours();
  if (hour >= 6)
    return { date: localDateISO(at), shift: hour < 14 ? "Day" : "Night" };
  const before = new Date(at);
  before.setDate(before.getDate() - 1);
  return { date: localDateISO(before), shift: "Night" };
}

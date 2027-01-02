/** Which alerts the bell shows at this station. */
export const ALERT_KEY = "alert_prefs";
export const ALERT_KINDS = [
  ["tank", "Fuel is low in a tank"],
  ["stock", "Shop stock is low"],
  ["credit", "Customers over their limit or late"],
  ["invoice", "Invoices past their date"],
  ["shift", "Shifts that were not closed"],
  ["compliance", "Permits and deadlines"],
  ["papers", "Papers that customers send from their page"],
  ["requests", "Changes that somebody outside this app asks for"],
  ["names", "Names that are written in several ways"],
  ["price", "Planned fuel prices"],
  ["access", "Access that runs out"],
] as const;
export interface AlertPrefs {
  off?: string[];
}
export const wantsAlert = (p: AlertPrefs | null | undefined, kind: string) =>
  !p?.off?.includes(kind);

/** What each person has read or put away, at this station. */
export const ALERT_MARKS_KEY = "alert_marks";
/** id of the alert: how serious it was, and when it was marked. */
type Marks = Record<string, [kind: string, at: number]>;
export interface AlertMarks {
  read?: Marks;
  hidden?: Marks;
}
interface Alert {
  id: string;
  type: string;
}
const DAY = 86_400_000;
/** A mark counts until the alert gets worse. Hiding lasts 30 days at most. */
const holds = (m: Marks | undefined, a: Alert, now: number, days: number) => {
  const v = m?.[a.id];
  return !!v && v[0] === a.type && now - v[1] < days * DAY;
};

export function sortAlerts<T extends Alert>(
  list: T[],
  marks: AlertMarks | undefined,
  now = Date.now(),
): { shown: T[]; hidden: T[]; unread: T[] } {
  const hidden = list.filter((a) => holds(marks?.hidden, a, now, 30));
  const shown = list.filter((a) => !hidden.includes(a));
  return {
    shown,
    hidden,
    unread: shown.filter((a) => !holds(marks?.read, a, now, 90)),
  };
}

export function withMarks(
  marks: AlertMarks | undefined,
  kind: "read" | "hidden",
  list: Alert[],
  now = Date.now(),
): AlertMarks {
  const fresh = (m: Marks | undefined) =>
    Object.fromEntries(
      Object.entries(m || {}).filter(([, v]) => now - v[1] < 90 * DAY),
    );
  return {
    read: fresh(marks?.read),
    hidden: fresh(marks?.hidden),
    [kind]: {
      ...fresh(marks?.[kind]),
      ...Object.fromEntries(list.map((a) => [a.id, [a.type, now]])),
    },
  };
}

export function withoutMark(
  marks: AlertMarks | undefined,
  id: string,
): AlertMarks {
  const { [id]: _gone, ...hidden } = marks?.hidden || {};
  return { ...marks, hidden };
}

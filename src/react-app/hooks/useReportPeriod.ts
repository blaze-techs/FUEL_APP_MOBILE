import { useState } from "react";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDateISO(d);
};

export const PERIODS = {
  today: "Today",
  week: "Last 7 days",
  month: "This month",
  last: "Last month",
  year: "This year",
  all: "Everything",
} as const;
export type Period = keyof typeof PERIODS;

export function periodRange(p: Period): { from: string; to: string } {
  const today = todayLocalISO();
  const now = new Date();
  if (p === "today") return { from: today, to: today };
  if (p === "week") return { from: daysAgo(6), to: today };
  if (p === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  if (p === "last")
    return {
      from: localDateISO(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: localDateISO(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
  if (p === "year") return { from: `${today.slice(0, 4)}-01-01`, to: today };
  return { from: "2000-01-01", to: today };
}

// Reports next to each other show the same period until another one is picked.
let chosen: Period = "month";

export function useReportPeriod() {
  const [period, set] = useState<Period>(chosen);
  return {
    period,
    ...periodRange(period),
    setPeriod: (p: Period) => {
      chosen = p;
      set(p);
    },
  };
}

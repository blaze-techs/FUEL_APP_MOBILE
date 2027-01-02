/** The payroll that is open, those that are closed, and the advances that the
 * sales put on it. */
import { useCallback, useMemo } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { todayLocalISO } from "@/react-app/lib/dates";
import { nameKey } from "@/react-app/lib/names";
import {
  CLOSED_KEY,
  closedList,
  openPeriod,
  periodId,
  type ClosedPayroll,
} from "@/react-app/lib/payroll-close";
import {
  ADVANCES_KEY,
  NOT_AN_ADVANCE,
  findAdvances,
  firstDay,
  placeAdvances,
  type AdvanceBook,
  type SaleAdvance,
} from "@/react-app/lib/sales-advances";

export function usePayrollBook() {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const { state } = useFuel();
  const stationId = currentStation?.id;
  const rows = useCloudKV<any[] | null>("payroll_employees", stationId, null);
  const settings = useCloudKV<any>("payroll_settings", stationId, null);
  const closedRow = useCloudKV<ClosedPayroll[] | null>(
    CLOSED_KEY,
    stationId,
    null,
  );
  const book = useCloudKV<AdvanceBook | null>(ADVANCES_KEY, stationId, null);
  const loans = useCloudKV<any[] | null>("staff_loans", stationId, null);
  const expenses = useCloudKV<any[] | null>("expenses_data", stationId, null);
  const history = state.salesHistory;
  const closed = useMemo(() => closedList(closedRow.data), [closedRow.data]);
  const today = todayLocalISO();
  const s = settings.data || {};
  const open = openPeriod(
    closed,
    Number(s.payroll_month ?? s.payrollMonth) || Number(today.slice(5, 7)),
    Number(s.payroll_year ?? s.payrollYear) || Number(today.slice(0, 4)),
  );
  const month = periodId(open.month, open.year);
  const advances = useMemo(
    () => findAdvances({ history, expenses: expenses.data }),
    [history, expenses.data],
  );
  const now: AdvanceBook = useMemo(
    () => ({
      since: book.data?.since || firstDay(month, today),
      people: book.data?.people || {},
      choices: book.data?.choices || {},
    }),
    [book.data, month, today],
  );
  const plan = useMemo(
    () =>
      placeAdvances({
        advances,
        rows: rows.data || [],
        book: now,
        closed,
        loans: loans.data || [],
        expenses: expenses.data,
        month,
        history,
      }),
    [
      advances,
      rows.data,
      now,
      closed,
      loans.data,
      expenses.data,
      month,
      history,
    ],
  );
  const by = user?.name || user?.email || "Unknown";
  const setBook = book.setData;
  const setExpenses = expenses.setData;
  const write = useCallback(
    (
      list: Array<{ a: SaleAdvance; to: string | null }>,
      learn: boolean,
    ): void =>
      setBook((b) => {
        const people = { ...b?.people };
        const choices = { ...b?.choices };
        const at = new Date().toISOString();
        for (const { a, to } of list) {
          if (!to) delete choices[a.id];
          else choices[a.id] = { to, by, at };
          if (learn && to && a.who) people[nameKey("staff", a.who)] = to;
        }
        return { since: b?.since || now.since, people, choices };
      }),
    [setBook, now.since, by],
  );
  /** Puts them on the open payroll. The name is known from then on, and the
   * expense is approved with it. */
  const approve = useCallback(
    (list: Array<{ a: SaleAdvance; to: string }>) => {
      write(list, true);
      const ids = new Set(
        list.flatMap(({ a }) => /^exp:([^|]+)/.exec(a.id)?.[1] ?? []),
      );
      if (ids.size)
        setExpenses((l) =>
          (l || []).map((e) =>
            ids.has(String(e?.id)) && (e.status || "pending") === "pending"
              ? { ...e, status: "approved", approvedBy: by }
              : e,
          ),
        );
    },
    [write, setExpenses, by],
  );
  /** Off the list, and off the pay when it was on it. */
  const remove = useCallback(
    (a: SaleAdvance) => write([{ a, to: NOT_AN_ADVANCE }], false),
    [write],
  );
  /** Back on the list, as if nobody had decided. */
  const undo = useCallback(
    (a: SaleAdvance) => write([{ a, to: null }], false),
    [write],
  );
  return {
    stationId,
    by,
    open,
    closed,
    setClosed: closedRow.setData,
    rows: rows.data || [],
    setRows: rows.setData,
    plan,
    book: now,
    hasBook: !!book.data,
    setBook,
    approve,
    remove,
    undo,
    /** Everything has arrived: only then may a pay be changed by itself. */
    ready:
      !!stationId &&
      ![rows, settings, closedRow, book, loans, expenses].some(
        (k) => k.loading,
      ) &&
      Object.keys(history || {}).length > 0,
  };
}

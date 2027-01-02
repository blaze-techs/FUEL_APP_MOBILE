/** Puts advances from the sales on the open payroll, for whoever runs it. */
import { useEffect } from "react";
import { usePayrollBook } from "@/react-app/hooks/usePayrollBook";
import { payrollKey } from "@/react-app/lib/team";
import { periodName } from "@/react-app/lib/payroll-close";
import { toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function AdvanceSync() {
  const b = usePayrollBook();
  const { ready, plan, rows, setRows, hasBook, setBook, book, open } = b;
  useEffect(() => {
    if (!ready || !rows.length) return;
    // A figure that is still being corrected settles first.
    const timer = setTimeout(() => {
      if (!hasBook && plan.placed.length) setBook(book);
      if (!plan.changed) return;
      const before = new Map(rows.map((r) => [payrollKey(r), r]));
      setRows(plan.rows);
      const fresh = plan.placed.filter(
        (a) =>
          a.state === "on" &&
          !(a.id in (before.get(a.person || "")?.advance_sales || {})),
      );
      if (fresh.length)
        toastSuccess(
          fresh.length === 1
            ? `The advance of ${formatNumber(fresh[0].amount, 2)} to ${fresh[0].name} is on the payroll of ${periodName(open)}.`
            : `${fresh.length} advances from the sales are on the payroll of ${periodName(open)}.`,
        );
    }, 1500);
    return () => clearTimeout(timer);
  }, [ready, plan, rows, setRows, hasBook, setBook, book, open]);
  return null;
}

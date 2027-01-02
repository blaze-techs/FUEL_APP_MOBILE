/** Keeps the pay in step with the advances that are approved, when a shift or
 * an expense is corrected later. */
import { useEffect } from "react";
import { usePayrollBook } from "@/react-app/hooks/usePayrollBook";

export default function AdvanceSync() {
  const b = usePayrollBook();
  const { ready, plan, rows, setRows, hasBook, setBook, book } = b;
  useEffect(() => {
    if (!ready || !rows.length) return;
    // A figure that is still being corrected settles first.
    const timer = setTimeout(() => {
      if (!hasBook && plan.placed.length) setBook(book);
      if (!plan.changed) return;
      setRows(plan.rows);
    }, 1500);
    return () => clearTimeout(timer);
  }, [ready, plan, rows, setRows, hasBook, setBook, book]);
  return null;
}

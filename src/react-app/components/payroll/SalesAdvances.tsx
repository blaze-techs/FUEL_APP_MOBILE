/** Advances that the sales paid out: on whose pay they are, and whose is not
 * known yet. */
import { useState } from "react";
import { HandCoins } from "lucide-react";
import { Empty } from "@/react-app/components/ui/Bits";
import type { usePayrollBook } from "@/react-app/hooks/usePayrollBook";
import { periodName } from "@/react-app/lib/payroll-close";
import {
  NOT_AN_ADVANCE,
  type AdvanceState,
  type PlacedAdvance,
} from "@/react-app/lib/sales-advances";
import { payrollKey, payrollName } from "@/react-app/lib/team";
import { formatNumber } from "@/react-app/utils/formatUtils";

const ASKS: AdvanceState[] = ["who", "typed", "loan"];

export default function SalesAdvances({
  book,
  currency,
  canChange,
  onlyAsks = false,
}: {
  book: ReturnType<typeof usePayrollBook>;
  currency: string;
  canChange: boolean;
  /** On the pay run: nothing is shown when everything is placed. */
  onlyAsks?: boolean;
}) {
  const [old, setOld] = useState(false);
  const [limit, setLimit] = useState(20);
  const { plan, open, rows, choose } = book;
  const money = (n: number) => `${currency} ${formatNumber(n, 2)}`;
  const asks = plan.placed.filter((a) => ASKS.includes(a.state));
  const before = plan.placed.filter((a) => a.state === "old");
  const rest = plan.placed.filter(
    (a) => !ASKS.includes(a.state) && (a.state !== "old" || old),
  );
  if (onlyAsks && !asks.length) return null;
  const say = (a: PlacedAdvance): string => {
    switch (a.state) {
      case "on":
        return `On the pay of ${a.name}, ${periodName(open)}`;
      case "closed":
        return `On the pay of ${a.name || "somebody who left"}, in a payroll that is closed`;
      case "typed":
        return `${a.name} has an advance that was typed by hand. Is it this one?`;
      case "loan":
        return `${a.name} has the same amount under Advances given. Is it this one?`;
      case "old":
        return "From before this was kept. It is on no payroll.";
      case "none":
        return "Not taken from anybody's pay";
      default:
        return a.who
          ? `Nobody on the payroll is surely "${a.who}". Whose is it?`
          : "No name is written. Whose is it?";
    }
  };
  const row = (a: PlacedAdvance) => (
    <li key={a.id} className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-[10rem] flex-1 font-medium">{a.text}</span>
        <span className="font-bold tabular-nums">{money(a.amount)}</span>
      </div>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {a.date}, {a.where}. {say(a)}
      </p>
      {canChange && (
        <div className="flex flex-wrap items-center gap-2">
          {a.person && a.name && a.state !== "on" && a.state !== "closed" && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => choose(a, a.person!, a.state === "who")}
            >
              {a.state === "typed" || a.state === "loan"
                ? `No, add it for ${a.name}`
                : `It is ${a.name}`}
            </button>
          )}
          {(a.state === "typed" || a.state === "loan") && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => choose(a, NOT_AN_ADVANCE, false)}
            >
              Yes, the same one
            </button>
          )}
          <select
            aria-label={`Whose advance is "${a.text}" of ${a.date}`}
            className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-700"
            value={
              a.state === "on" || a.state === "closed"
                ? a.person
                : a.state === "none"
                  ? NOT_AN_ADVANCE
                  : ""
            }
            onChange={(e) =>
              e.target.value &&
              choose(
                a,
                e.target.value,
                e.target.value !== NOT_AN_ADVANCE && !!a.who,
              )
            }
          >
            <option value="">
              {a.state === "who" && !a.person ? "Choose the person" : "Another"}
            </option>
            {rows.map((r) => (
              <option key={payrollKey(r)} value={payrollKey(r)}>
                {payrollName(r)}
              </option>
            ))}
            <option value={NOT_AN_ADVANCE}>Take it from nobody</option>
          </select>
        </div>
      )}
    </li>
  );
  return (
    <section className="card space-y-2" aria-label="Advances from the sales">
      <h3 className="flex items-center gap-2 font-semibold">
        <HandCoins size={18} className="text-amber-600 dark:text-amber-400" />
        Advances from the sales
      </h3>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        An expense such as &quot;Advance John 2,000&quot; on a shift goes on the
        pay of John by itself.
      </p>
      {asks.length > 0 && (
        <div className="rounded-lg border border-amber-400 px-3">
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {asks.map(row)}
          </ul>
        </div>
      )}
      {!onlyAsks &&
        (rest.length ? (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {rest.slice(0, limit).map(row)}
          </ul>
        ) : (
          !asks.length && <Empty>No advances in the sales yet.</Empty>
        ))}
      {!onlyAsks && rest.length > limit && (
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => setLimit(limit + 30)}
        >
          Show more
        </button>
      )}
      {!onlyAsks && before.length > 0 && !old && (
        <button
          type="button"
          className="text-sm underline"
          onClick={() => setOld(true)}
        >
          Show {before.length} from before {book.book.since}
        </button>
      )}
    </section>
  );
}

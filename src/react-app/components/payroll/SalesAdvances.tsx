/** Advances that the sales paid out in the month of the open payroll. Each one
 * is approved for somebody's pay, or taken off the list. */
import { useState } from "react";
import { Check, HandCoins, Trash2, Undo2 } from "lucide-react";
import { Empty } from "@/react-app/components/ui/Bits";
import type { usePayrollBook } from "@/react-app/hooks/usePayrollBook";
import { periodName } from "@/react-app/lib/payroll-close";
import type { PlacedAdvance } from "@/react-app/lib/sales-advances";
import { payrollKey, payrollName } from "@/react-app/lib/team";
import { toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function SalesAdvances({
  book,
  currency,
  canChange,
}: {
  book: ReturnType<typeof usePayrollBook>;
  currency: string;
  canChange: boolean;
}) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [more, setMore] = useState<"" | "late" | "none">("");
  const { plan, open, rows, approve, remove, undo } = book;
  const money = (n: number) => `${currency} ${formatNumber(n, 2)}`;
  const month = periodName(open);
  const of = (...s: PlacedAdvance["state"][]) =>
    plan.placed.filter((a) => s.includes(a.state));
  const waiting = of("wait");
  const on = of("on");
  const late = of("late");
  const removed = of("none").filter((a) =>
    a.date.startsWith(`${open.year}-${String(open.month).padStart(2, "0")}`),
  );
  const sum = (l: PlacedAdvance[]) => l.reduce((s, a) => s + a.amount, 0);
  const personOf = (a: PlacedAdvance) => picked[a.id] ?? a.person ?? "";
  const nameOf = (key: string) => {
    const row = rows.find((r) => payrollKey(r) === key);
    return row ? payrollName(row) : "";
  };
  /** Nothing to think about: the name fits one person, and nothing is double. */
  const clear = waiting.filter((a) => a.sure && !a.hint && !picked[a.id]);

  const line = (a: PlacedAdvance, note: string) => (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-[10rem] flex-1 font-medium">{a.text}</span>
        <span className="font-bold tabular-nums">{money(a.amount)}</span>
      </div>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {a.date}, {a.where}.{note && ` ${note}`}
      </p>
    </>
  );
  const choice = (a: PlacedAdvance) => {
    const to = personOf(a);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`Whose advance is "${a.text}" of ${a.date}`}
          className="rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
          value={to}
          onChange={(e) => setPicked({ ...picked, [a.id]: e.target.value })}
        >
          <option value="">Choose the person</option>
          {rows.map((r) => (
            <option key={payrollKey(r)} value={payrollKey(r)}>
              {payrollName(r)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!to}
          onClick={() => {
            approve([{ a, to }]);
            toastSuccess(
              `${money(a.amount)} comes off the pay of ${nameOf(to)} for ${month}.`,
            );
          }}
        >
          <Check size={14} /> Approve
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          aria-label={`Remove ${a.text} of ${a.date}`}
          onClick={() => remove(a)}
        >
          <Trash2 size={14} /> Remove
        </button>
      </div>
    );
  };
  const doubt = (a: PlacedAdvance) =>
    a.hint === "typed"
      ? `${a.name} has an advance that was typed by hand. Remove this one if it is the same.`
      : a.hint === "loan"
        ? `${a.name} was given the same sum below. Remove this one if it is the same.`
        : !a.person
          ? "Nobody on the payroll has this name."
          : a.sure
            ? ""
            : `The name is not written the same. Is it ${a.name}?`;

  return (
    <section className="card space-y-3" aria-label="Advances from the sales">
      <div>
        <h3 className="flex items-center gap-2 font-semibold">
          <HandCoins size={18} className="text-amber-600 dark:text-amber-400" />
          Advances from the sales, {month}
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Expenses such as &quot;Advance John 2,000&quot;. They come off the pay
          when you approve them. Remove what is written down already: the
          expense itself stays.
        </p>
      </div>
      {!waiting.length && !on.length && (
        <Empty>
          No advances in the sales of {month}
          {removed.length ? ", except what you removed" : ""}.
        </Empty>
      )}
      {waiting.length > 0 && (
        <div className="rounded-lg border border-amber-400 px-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
            <h4 className="font-medium">
              To approve: {waiting.length}, {money(sum(waiting))}
            </h4>
            {canChange && clear.length > 1 && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  approve(clear.map((a) => ({ a, to: a.person! })));
                  toastSuccess(
                    `${clear.length} advances are on the payroll of ${month}.`,
                  );
                }}
              >
                Approve the {clear.length} with a clear name
              </button>
            )}
          </div>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {waiting.map((a) => (
              <li key={a.id} className="space-y-2 py-3">
                {line(a, doubt(a))}
                {canChange && choice(a)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {on.length > 0 && (
        <div>
          <h4 className="font-medium">
            On the payroll: {on.length}, {money(sum(on))}
          </h4>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {on.map((a) => (
              <li key={a.id} className="space-y-1 py-3">
                {line(a, `On the pay of ${a.name || "somebody who left"}.`)}
                {canChange && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    aria-label={`Remove ${a.text} of ${a.date} from the pay`}
                    onClick={() => remove(a)}
                  >
                    <Trash2 size={14} /> Remove from the pay
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-4">
        {removed.length > 0 && (
          <button
            type="button"
            className="text-sm underline"
            aria-expanded={more === "none"}
            onClick={() => setMore(more === "none" ? "" : "none")}
          >
            Removed: {removed.length}
          </button>
        )}
        {late.length > 0 && (
          <button
            type="button"
            className="text-sm underline"
            aria-expanded={more === "late"}
            onClick={() => setMore(more === "late" ? "" : "late")}
          >
            Missed in closed months: {late.length}
          </button>
        )}
      </div>
      {more === "none" && removed.length > 0 && (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {removed.map((a) => (
            <li key={a.id} className="space-y-1 py-3">
              {line(a, "On nobody's pay.")}
              {canChange && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => undo(a)}
                >
                  <Undo2 size={14} /> Put back
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {more === "late" && late.length > 0 && (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {late.map((a) => (
            <li key={a.id} className="space-y-2 py-3">
              {line(a, `Its month is closed. It can still go on ${month}.`)}
              {canChange && choice(a)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

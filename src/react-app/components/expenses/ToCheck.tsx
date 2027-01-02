/** Expenses that say nothing, such as "3", and money that is written down
 * twice. Nothing is changed or deleted by itself. */
import { useState } from "react";
import { Trash2, TriangleAlert } from "lucide-react";
import { Ask, inputClass } from "@/react-app/components/ui/Bits";
import { unclear } from "@/react-app/lib/expense-check";
import { switchToTab } from "@/react-app/lib/mpesa-integration-service";
import {
  guessCategory,
  SOURCE_LABELS,
  type Doubt,
  type Expense,
} from "@/react-app/lib/spending";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

export default function ToCheck({
  doubts,
  money,
  onChange,
  onDelete,
}: {
  doubts: Doubt[];
  money: (n: number) => string;
  onChange: (id: string, d: Partial<Expense>) => void;
  onDelete: (ids: string[]) => void;
}) {
  const [words, setWords] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [limit, setLimit] = useState(8);
  if (!doubts.length) return null;
  const mine = doubts.filter((d) => d.spending.expense);
  const picked = mine.filter((d) => chosen.has(d.spending.id));
  const total = picked.reduce((s, d) => s + d.spending.amount, 0);
  return (
    <section
      className="card space-y-3 border border-amber-400"
      aria-label="Expenses to check"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <TriangleAlert size={18} className="text-amber-600" />
        {doubts.length} to check
      </h3>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        These say nothing, or are written down twice. They count in the totals
        until you change them.
      </p>
      <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {doubts.slice(0, limit).map(({ spending: s, why, copy }) => {
          const name = (words[s.id] ?? "").trim();
          return (
            <li key={`${s.source}-${s.id}`} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {s.expense && (
                  <input
                    type="checkbox"
                    aria-label={`Choose ${s.description} of ${s.date}`}
                    checked={chosen.has(s.id)}
                    onChange={() =>
                      setChosen((c) => {
                        const n = new Set(c);
                        if (!n.delete(s.id)) n.add(s.id);
                        return n;
                      })
                    }
                  />
                )}
                <span className="min-w-[9rem] flex-1">
                  <span className="font-medium">
                    {s.description || "No description"}
                  </span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {s.date}, {SOURCE_LABELS[s.source]}. {why}
                    {copy && copy.description !== s.description
                      ? ` There: ${copy.description}.`
                      : ""}
                  </span>
                </span>
                <span className="font-bold tabular-nums">
                  {money(s.amount)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!s.expense ? (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => switchToTab(s.tab)}
                  >
                    Correct it on the shift page
                  </button>
                ) : copy ? (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => onChange(s.id, { checked: true })}
                  >
                    Both are right
                  </button>
                ) : (
                  <form
                    className="flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const bad = unclear(name);
                      if (bad) return void toastError(bad);
                      onChange(s.id, {
                        description: name,
                        ...(s.category === "other" && {
                          category: guessCategory(name),
                        }),
                      });
                      toastSuccess("Expense changed.");
                    }}
                  >
                    <input
                      aria-label={`What was ${money(s.amount)} of ${s.date} for?`}
                      placeholder="What was it for?"
                      className={`${inputClass} !w-52`}
                      value={words[s.id] ?? ""}
                      onChange={(e) =>
                        setWords({ ...words, [s.id]: e.target.value })
                      }
                    />
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={!name}
                    >
                      Save
                    </button>
                  </form>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {doubts.length > limit && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setLimit(limit + 30)}
          >
            Show more
          </button>
        )}
        {mine.length > 1 && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              setLimit(doubts.length);
              setChosen(
                picked.length === mine.length
                  ? new Set()
                  : new Set(mine.map((d) => d.spending.id)),
              );
            }}
          >
            {picked.length === mine.length ? "Choose none" : "Choose all"}
          </button>
        )}
        {picked.length > 0 && (
          <button
            type="button"
            className="btn btn-outline btn-sm text-red-700 dark:text-red-400"
            onClick={() => setAsking(true)}
          >
            <Trash2 size={14} /> Delete {picked.length}
          </button>
        )}
      </div>
      {asking && (
        <Ask
          title={`Delete ${picked.length} ${picked.length === 1 ? "expense" : "expenses"}?`}
          yes="Delete"
          onNo={() => setAsking(false)}
          onYes={() => {
            onDelete(picked.map((d) => d.spending.id));
            setChosen(new Set());
            setAsking(false);
            toastSuccess("Deleted.");
          }}
        >
          Together {money(total)}. This cannot be undone.
        </Ask>
      )}
    </section>
  );
}

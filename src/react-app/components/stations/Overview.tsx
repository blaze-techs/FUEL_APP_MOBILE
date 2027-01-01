/* How the stations are doing, side by side, and what each needs. */
import { ArrowRight, TriangleAlert } from "lucide-react";
import type { StationBook } from "@/react-app/components/StationManager";
import { Empty, Stat } from "@/react-app/components/ui/Bits";
import type { Station } from "@/react-app/context/StationContext";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { formatNumber } from "@/react-app/utils/formatUtils";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
export const moneyOf = (s: Station, n: number) =>
  `${s.currencySymbol || getCurrencySymbol(s.currency)} ${formatNumber(n, 0)}`;

/** Sold on each of the last 14 days. */
function Days({ days }: { days: Array<{ day: string; amount: number }> }) {
  const most = Math.max(...days.map((d) => d.amount), 1);
  return (
    <div
      role="img"
      aria-label={`Sales of the last ${days.length} days`}
      className="flex h-14 items-end gap-0.5"
    >
      {days.map((d) => (
        <span
          key={d.day}
          title={`${d.day}: ${formatNumber(d.amount, 0)}`}
          className="flex-1 rounded-t bg-emerald-600 dark:bg-emerald-500"
          style={{
            height: `${Math.max(d.amount ? 6 : 2, (d.amount / most) * 100)}%`,
            opacity: d.amount ? 1 : 0.35,
          }}
        />
      ))}
    </div>
  );
}

export default function Overview({
  book,
  onStations,
}: {
  book: StationBook;
  onStations: () => void;
}) {
  const { owned, figures, openStation } = book;
  if (!owned.length)
    return (
      <div className="space-y-3">
        <Empty>You have no station of your own yet.</Empty>
        <button type="button" className="btn btn-primary" onClick={onStations}>
          Add a station
        </button>
      </div>
    );
  const known = owned.filter((s) => figures[s.id] && !figures[s.id].failed);
  // Shillings and dollars cannot be added up.
  const one = new Set(owned.map((s) => s.currency || "")).size === 1;
  const sum = (f: "today" | "week" | "weekBefore" | "month" | "owed") =>
    known.reduce((n, s) => n + figures[s.id][f], 0);
  const change = sum("weekBefore")
    ? Math.round((sum("week") / sum("weekBefore") - 1) * 100)
    : null;
  const ranked = [...owned].sort(
    (a, b) => (figures[b.id]?.month || 0) - (figures[a.id]?.month || 0),
  );
  return (
    <div className="space-y-4">
      {one && known.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Sold today" value={moneyOf(owned[0], sum("today"))} />
          <Stat
            label="The last 7 days"
            value={moneyOf(owned[0], sum("week"))}
            note={
              change === null
                ? undefined
                : `${Math.abs(change)}% ${change < 0 ? "less" : "more"} than the 7 days before`
            }
            tone={change !== null && change < -10 ? "warn" : "plain"}
          />
          <Stat label="This month" value={moneyOf(owned[0], sum("month"))} />
          <Stat
            label="Customers owe"
            value={moneyOf(owned[0], sum("owed"))}
            tone={sum("owed") ? "warn" : "good"}
          />
        </div>
      )}
      <ul className="grid items-start gap-4 lg:grid-cols-2">
        {ranked.map((s) => {
          const f = figures[s.id];
          return (
            <li key={s.id} className={`${box} space-y-3`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="break-words text-base font-bold text-gray-900 dark:text-white">
                    {s.name}
                  </h2>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    {s.location || "No place written down"}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Open ${s.name}`}
                  onClick={() => openStation(s.id)}
                >
                  Open <ArrowRight size={14} />
                </button>
              </div>
              {!f ? (
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  Reading its books.
                </p>
              ) : f.failed ? (
                <p role="alert" className="text-sm">
                  Its books could not be read. Check your internet and press
                  Update.
                </p>
              ) : (
                <>
                  <Days days={f.days} />
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    {(
                      [
                        ["Today", moneyOf(s, f.today)],
                        ["7 days", moneyOf(s, f.week)],
                        ["Month", moneyOf(s, f.month)],
                        ["Litres, month", formatNumber(f.litresMonth, 0)],
                        ["Owed", moneyOf(s, f.owed)],
                        ["At work now", String(f.hereNow)],
                        ["Last shift", f.lastShift || "None"],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <dt className="text-xs text-gray-600 dark:text-gray-300">
                          {k}
                        </dt>
                        <dd className="break-words font-semibold tabular-nums text-gray-900 dark:text-white">
                          {v}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {f.tasks.length > 0 ? (
                    <ul className="divide-y divide-gray-200 border-t border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                      {f.tasks.map((t) => (
                        <li key={t.text}>
                          <button
                            type="button"
                            className="flex min-h-10 w-full items-center gap-2 text-left text-sm text-gray-900 hover:underline dark:text-white"
                            onClick={() => openStation(s.id, t.tab, t.subTab)}
                          >
                            <TriangleAlert
                              size={15}
                              className={`shrink-0 ${t.urgent ? "text-red-600" : "text-amber-600"}`}
                            />
                            <span className="min-w-0 flex-1 break-words">
                              {t.text}
                            </span>
                            <ArrowRight size={14} className="shrink-0" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-emerald-800 dark:text-emerald-300">
                      Nothing is missing.
                    </p>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {known.length > 0 && (
        <button
          type="button"
          className="btn btn-outline"
          onClick={() =>
            downloadCsv("stations.csv", [
              [
                "Station",
                "Place",
                "Currency",
                "Today",
                "7 days",
                "7 days before",
                "Month",
                "Litres in the month",
                "Customers owe",
                "Last shift",
                "Missing",
              ],
              ...known.map((s) => {
                const f = figures[s.id];
                return [
                  s.name,
                  s.location,
                  s.currency,
                  f.today,
                  f.week,
                  f.weekBefore,
                  f.month,
                  f.litresMonth,
                  f.owed,
                  f.lastShift,
                  f.tasks.map((t) => t.text).join("; "),
                ];
              }),
            ])
          }
        >
          Download as CSV
        </button>
      )}
    </div>
  );
}

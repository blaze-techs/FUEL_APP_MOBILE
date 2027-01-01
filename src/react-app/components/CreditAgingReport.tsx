/* How old each debt is. Payments settle the oldest purchases first; the part
 * still unpaid is put in the column of its own age. */
import { CalendarClock, Download, Printer } from "lucide-react";
import { Empty, Stat } from "@/react-app/components/ui/Bits";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { BUCKETS } from "@/react-app/lib/customer-ledger";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  navigateToTab,
  type CreditPrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { toastError } from "@/react-app/lib/toast";
import { printHtml } from "@/react-app/lib/unified-print";
import { formatNumber } from "@/react-app/utils/formatUtils";

const esc = (s: string) => s.replace(/[<>&]/g, "");

export default function CreditAgingReport() {
  const currency = getCurrencySymbol();
  const { debts, total, overdue } = useCustomerDebts();
  const rows = debts
    .filter((d) => d.owed > 0.005)
    .sort((a, b) => b.oldestDays - a.oldestDays);
  const fmt = (v: number) => (v ? formatNumber(v, 2) : "");
  const sum = (b: (typeof BUCKETS)[number]) =>
    rows.reduce((s, r) => s + r.buckets[b], 0);
  const head = [
    "Customer",
    ...BUCKETS.map((b) => `${b} days`),
    "Owes",
    "Overdue",
  ];

  const print = () =>
    void printHtml(
      `<h2>Debts by age, ${todayLocalISO()}</h2><table><thead><tr>${head
        .map((h) => `<th>${h}</th>`)
        .join("")}</tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${esc(r.name)}</td>${[...BUCKETS.map((b) => r.buckets[b]), r.owed, r.overdue].map((v) => `<td style="text-align:right">${fmt(v)}</td>`).join("")}</tr>`,
        )
        .join(
          "",
        )}<tr><th>Total</th>${[...BUCKETS.map(sum), total, overdue].map((v) => `<th style="text-align:right">${formatNumber(v, 2)}</th>`).join("")}</tr></tbody></table>`,
      { title: "Debts by age", logo: true },
    ).catch((e) => toastError((e as Error).message));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-bold">
            <CalendarClock size={18} /> Debts by age
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Credit accounts and fuel statements together. A statement counts as
            overdue after 30 days.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-outline"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(`debts-by-age-${todayLocalISO()}.csv`, [
                head,
                ...rows.map((r) => [
                  r.name,
                  ...BUCKETS.map((b) => r.buckets[b]),
                  r.owed.toFixed(2),
                  r.overdue.toFixed(2),
                ]),
              ])
            }
          >
            <Download size={16} /> CSV
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!rows.length}
            onClick={print}
          >
            <Printer size={16} /> Print
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {BUCKETS.map((b) => (
          <Stat
            key={b}
            label={`${b} days`}
            value={`${currency} ${formatNumber(sum(b), 2)}`}
            tone={
              !sum(b) || b === "0-30" ? "plain" : b === "90+" ? "bad" : "warn"
            }
            note={`${rows.filter((r) => r.buckets[b] > 0).length} customers`}
          />
        ))}
      </div>
      {rows.length === 0 ? (
        <Empty>Nobody owes you money.</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-600">
                {[...head, ""].map((h, i) => (
                  <th
                    key={i}
                    className={`p-2 ${i ? "text-right" : "text-left"}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.name}
                  className="border-b border-gray-100 dark:border-gray-800"
                >
                  <td className="p-2 font-medium">{r.name}</td>
                  {BUCKETS.map((b) => (
                    <td key={b} className="p-2 text-right">
                      {fmt(r.buckets[b])}
                    </td>
                  ))}
                  <td className="p-2 text-right font-semibold">
                    {formatNumber(r.owed, 2)}
                  </td>
                  <td className="p-2 text-right text-red-700 dark:text-red-400">
                    {fmt(r.overdue)}
                  </td>
                  <td className="p-2 text-right">
                    {r.accountId && (
                      <>
                        <button
                          type="button"
                          className="text-sm font-medium text-blue-700 underline dark:text-blue-300"
                          onClick={() =>
                            navigateToTab("credit", {
                              customerName: r.name,
                            } satisfies CreditPrefill)
                          }
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          className="ml-3 text-sm font-medium text-blue-700 underline dark:text-blue-300"
                          onClick={() =>
                            navigateToTab("credit", {
                              customerName: r.name,
                              subTab: "portal",
                            } satisfies CreditPrefill)
                          }
                        >
                          Account page
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="p-2">Total</td>
                {BUCKETS.map((b) => (
                  <td key={b} className="p-2 text-right">
                    {formatNumber(sum(b), 2)}
                  </td>
                ))}
                <td className="p-2 text-right">{formatNumber(total, 2)}</td>
                <td className="p-2 text-right">{formatNumber(overdue, 2)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

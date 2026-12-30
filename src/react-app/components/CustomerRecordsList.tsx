/**
 * A customer's records, each with view, PDF, spreadsheet and print. Used on the
 * page the customer opens and in the owner's portal tab, so both see the same.
 */
import { useState } from "react";
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  Printer,
  FolderOpen,
} from "lucide-react";
import type { CustomerRecord } from "@/react-app/lib/customer-records";
import {
  downloadRecordCsv,
  downloadRecordPdf,
  formatCell,
  printRecord,
  type RecordParty,
} from "@/react-app/lib/customer-record-files";

type Action = (record: CustomerRecord, party: RecordParty) => Promise<void>;

const ACTIONS: { label: string; icon: typeof Printer; run: Action }[] = [
  { label: "PDF", icon: Download, run: downloadRecordPdf },
  { label: "Excel (CSV)", icon: FileSpreadsheet, run: downloadRecordCsv },
  { label: "Print", icon: Printer, run: printRecord },
];

export default function CustomerRecordsList({
  records,
  party,
}: {
  records: CustomerRecord[];
  party: RecordParty;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const run = async (key: string, action: Action, record: CustomerRecord) => {
    setBusy(key);
    setError("");
    try {
      await action(record, party);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "That did not work. Try again.",
      );
    } finally {
      setBusy("");
    }
  };

  return (
    <section
      aria-label="Records"
      className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5"
    >
      <div className="px-4 sm:px-5 py-3 border-b border-gray-100 dark:border-white/10">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2">
          <FolderOpen className="w-4 h-4 text-emerald-600" /> Records
        </h2>
        <p className="text-xs text-gray-600 dark:text-gray-400">
          View, download or print.
        </p>
      </div>
      {error && (
        <p
          role="alert"
          className="px-4 sm:px-5 py-2 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      )}
      <ul className="divide-y divide-gray-100 dark:divide-white/10">
        {records.map((record) => {
          const open = openId === record.id;
          return (
            <li key={record.id} className="px-4 sm:px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : record.id)}
                  className="flex w-full sm:w-auto sm:flex-1 items-center gap-2 text-left min-h-[40px]"
                >
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`}
                  />
                  <span>
                    <span className="block text-sm font-medium text-gray-900 dark:text-white">
                      {record.title}
                    </span>
                    <span className="block text-xs text-gray-600 dark:text-gray-400">
                      {record.rows.length + record.omitted}{" "}
                      {record.rows.length + record.omitted === 1
                        ? "entry"
                        : "entries"}
                    </span>
                  </span>
                </button>
                {ACTIONS.map(({ label, icon: Icon, run: action }) => {
                  const key = `${record.id}:${label}`;
                  return (
                    <button
                      key={label}
                      type="button"
                      disabled={busy !== ""}
                      onClick={() => run(key, action, record)}
                      aria-label={`${label}: ${record.title}`}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-gray-200 dark:border-white/15 text-xs font-medium text-gray-800 dark:text-gray-200 disabled:opacity-60"
                    >
                      <Icon className="w-4 h-4" />
                      {busy === key ? "Working…" : label}
                    </button>
                  );
                })}
              </div>
              {open && (
                <div className="mt-3">
                  <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-lg border border-gray-200 dark:border-white/10">
                    <table className="w-full !text-xs text-gray-900 dark:text-gray-100">
                      <thead className="bg-slate-700 sticky top-0">
                        <tr>
                          {record.columns.map((c) => (
                            <th
                              key={c.label}
                              className={`px-2 py-2 whitespace-nowrap !text-white ${c.kind === "text" ? "text-left" : "text-right"}`}
                            >
                              {c.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {record.rows.map((row, i) => (
                          <tr
                            key={i}
                            className="border-t border-gray-100 dark:border-white/10"
                          >
                            {row.map((value, j) => (
                              <td
                                key={j}
                                className={`px-2 py-1.5 ${record.columns[j].kind === "text" ? "text-left" : "text-right tabular-nums whitespace-nowrap"}`}
                              >
                                {formatCell(value, record.columns[j].kind)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <dl className="mt-2 flex flex-wrap justify-end gap-x-5 gap-y-1 text-xs text-gray-700 dark:text-gray-300">
                    {record.summary.map((s) => (
                      <div key={s.label} className="flex gap-1.5">
                        <dt>{s.label}:</dt>
                        <dd className="font-semibold tabular-nums">
                          {formatCell(s.value, s.kind, party.currencySymbol)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {record.omitted > 0 && (
                    <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                      Showing the latest {record.rows.length}. Totals include{" "}
                      {record.omitted} earlier entries.
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

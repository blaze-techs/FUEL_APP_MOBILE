import { placeLogo, stationLogo } from "@/react-app/lib/document-logo";
import { useMemo, useState } from "react";
import {
  Copy,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Printer,
} from "lucide-react";
import { copyText, whatsapp } from "@/react-app/components/ShiftFormats";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  fmt,
  monthReport,
  totalsRecord,
  type MonthReport,
} from "@/react-app/lib/shift-close";
import {
  listShifts,
  monthFormat,
  monthHead,
  monthName,
  rowShift,
} from "@/react-app/lib/shift-formats";
import { parseMonthTable } from "@/react-app/lib/shift-message";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { printHtml } from "@/react-app/lib/unified-print";

const percent = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(2)}% of revenue` : "";

const columns = (other: boolean) => [
  "Shift",
  "Petrol Ksh",
  "Diesel Ksh",
  ...(other ? ["Other Ksh"] : []),
  "Total Ksh",
  "Petrol L",
  "Diesel L",
  ...(other ? ["Other L"] : []),
];

const cells = (r: MonthReport["total"], other: boolean) => [
  fmt(r.petrolKsh),
  fmt(r.dieselKsh),
  ...(other ? [fmt(r.otherKsh)] : []),
  fmt(r.ksh),
  fmt(r.petrolL),
  fmt(r.dieselL),
  ...(other ? [fmt(r.otherL)] : []),
];

export async function monthPdf(m: MonthReport, station: string): Promise<void> {
  const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const doc = new JsPDF();
  await placeLogo(doc, stationLogo(), 156, 8, 40, 17, "right");
  const [name, ledger, period] = monthHead(m, station);
  doc.setFont("helvetica", "bold").setFontSize(15);
  doc.text(name, 14, 16);
  doc.setFont("helvetica", "normal").setFontSize(10);
  doc.text(ledger, 14, 22);
  // The PDF fonts have no tick mark.
  doc.text(doc.splitTextToSize(period.replace(" ✓", ""), 182), 14, 28);
  const other = m.total.otherKsh > 0;
  autoTable(doc, {
    startY: 38,
    head: [["", "Ksh", "Litres", "Share"]],
    body: [
      [
        "Total petrol sales",
        fmt(m.total.petrolKsh),
        fmt(m.total.petrolL),
        percent(m.total.petrolKsh, m.total.ksh),
      ],
      [
        "Total diesel sales",
        fmt(m.total.dieselKsh),
        fmt(m.total.dieselL),
        percent(m.total.dieselKsh, m.total.ksh),
      ],
      [
        "Grand total revenue",
        fmt(m.total.ksh),
        fmt(m.total.petrolL + m.total.dieselL + m.total.otherL),
        `${m.rows.length} shifts`,
      ],
    ],
    styles: { fontSize: 9 },
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
    headStyles: { fillColor: [31, 41, 55] },
  });
  autoTable(doc, {
    head: [columns(other)],
    body: m.rows.map((r) => [rowShift(r.key), ...cells(r, other)]),
    foot: [["Total", ...cells(m.total, other)]],
    showFoot: "lastPage",
    styles: { fontSize: 8, cellPadding: 1.4, halign: "right" },
    columnStyles: { 0: { halign: "left" } },
    headStyles: { fillColor: [31, 41, 55] },
    footStyles: { fillColor: [229, 231, 235], textColor: 20 },
  });
  if (m.missing.length) {
    const y = (doc as any).lastAutoTable.finalY + 8;
    doc.setFontSize(9);
    doc.text(
      doc.splitTextToSize(
        `Missing shifts in record: ${listShifts(m.missing)}`,
        182,
      ),
      14,
      y > 280 ? (doc.addPage(), 16) : y,
    );
  }
  doc.save(`${station} ${monthName(m.month)} fuel sales report.pdf`);
}

export default function MonthlySalesReport() {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const station = currentStation?.name || "Fuel station";
  const latest = Object.keys(state.salesHistory || {})
    .filter((k) => /^\d{4}-\d{2}-\d{2}_/.test(k))
    .sort()
    .pop();
  const [month, setMonth] = useState<string | null>(null);
  const shown = month ?? (latest || todayLocalISO()).slice(0, 7);
  const m = useMemo(
    () => monthReport(state.salesHistory, shown),
    [state.salesHistory, shown],
  );
  const before = useMemo(() => {
    const [y, mo] = shown.split("-").map(Number);
    const last = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7);
    // The same number of days, so a month that is not over compares fairly.
    const day = m.through?.slice(8);
    return day ? monthReport(state.salesHistory, last, `${last}-${day}`) : null;
  }, [state.salesHistory, shown, m.through]);
  const days = new Set(m.rows.map((r) => r.key.slice(0, 10))).size;
  const other = m.total.otherKsh > 0;
  const text = monthFormat(m, station);
  const head = columns(other);

  const [pasted, setPasted] = useState("");
  const table = useMemo(() => parseMonthTable(pasted, shown), [pasted, shown]);
  const fresh = table.rows.filter(
    (r) => !state.salesHistory?.[r.key] || state.salesHistory[r.key].totalsOnly,
  );
  const fill = () => {
    const at = new Date().toISOString();
    dispatch({
      type: "SET_SALES_HISTORY",
      payload: {
        ...state.salesHistory,
        ...Object.fromEntries(fresh.map((r) => [r.key, totalsRecord(r, at)])),
      },
    });
    setMonth(fresh[0].key.slice(0, 7));
    setPasted("");
    toastSuccess(`${fresh.length} shifts added.`);
  };

  const print = () =>
    void printHtml(
      `<h2>${station.replace(/[<>&]/g, "")}</h2><p>${monthHead(m, station).slice(1).join("<br>")}</p><table><thead><tr>${head
        .map((h) => `<th>${h}</th>`)
        .join("")}</tr></thead><tbody>${m.rows
        .map(
          (r) =>
            `<tr><td>${rowShift(r.key)}</td>${cells(r, other)
              .map((c) => `<td style="text-align:right">${c}</td>`)
              .join("")}</tr>`,
        )
        .join("")}<tr><th>Total</th>${cells(m.total, other)
        .map((c) => `<th style="text-align:right">${c}</th>`)
        .join("")}</tr></tbody></table>`,
      { title: `${monthName(shown)} fuel sales report`, logo: true },
    ).catch((e) => toastError((e as Error).message));

  return (
    <section className="card space-y-4" data-section="monthly-report">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Monthly Fuel Sales Report</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Added up from the saved shifts of {monthName(shown)}.
          </p>
        </div>
        <label className="text-sm">
          Month
          <input
            type="month"
            value={shown}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="mt-1 block rounded-lg border border-gray-300 bg-white p-2 dark:border-gray-600 dark:bg-gray-900"
          />
        </label>
      </div>

      {m.rows.length === 0 ? (
        <p className="rounded-lg bg-gray-50 p-4 text-sm dark:bg-gray-800">
          No shifts are saved for {monthName(shown)} yet.
        </p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ["Petrol", m.total.petrolKsh, m.total.petrolL],
                ["Diesel", m.total.dieselKsh, m.total.dieselL],
                [
                  "Grand total",
                  m.total.ksh,
                  m.total.petrolL + m.total.dieselL + m.total.otherL,
                ],
              ] as const
            ).map(([label, ksh, litres]) => (
              <div
                key={label}
                className="rounded-lg border border-gray-200 p-3 dark:border-gray-700"
              >
                <dt className="text-sm text-gray-600 dark:text-gray-300">
                  {label}
                </dt>
                <dd className="text-lg font-bold tabular-nums">
                  {fmt(ksh)} Ksh
                </dd>
                <dd className="text-sm tabular-nums text-gray-600 dark:text-gray-300">
                  {fmt(litres)} L
                  {label !== "Grand total" && `, ${percent(ksh, m.total.ksh)}`}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {fmt(m.total.ksh / Math.max(1, days))} Ksh a day on average.
            {before && before.total.ksh > 0 && (
              <>
                {" "}
                {m.total.ksh >= before.total.ksh ? "Up" : "Down"}{" "}
                {Math.abs(
                  ((m.total.ksh - before.total.ksh) / before.total.ksh) * 100,
                ).toFixed(1)}
                % on the same days of {monthName(before.month)}.
              </>
            )}
          </p>
          {m.missing.length > 0 && (
            <p
              role="status"
              className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100"
            >
              Not saved, so not in these totals: {listShifts(m.missing)}.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                void monthPdf(m, station).catch((e) =>
                  toastError((e as Error).message),
                )
              }
            >
              <Download size={16} /> Download PDF
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                downloadCsv(`fuel-sales-${shown}.csv`, [
                  head,
                  ...[...m.rows, { key: "", ...m.total }].map((r) => [
                    r.key.replace("_", " ") || "Total",
                    r.petrolKsh,
                    r.dieselKsh,
                    ...(other ? [r.otherKsh] : []),
                    r.ksh,
                    r.petrolL,
                    r.dieselL,
                    ...(other ? [r.otherL] : []),
                  ]),
                ])
              }
            >
              <FileSpreadsheet size={16} /> CSV
            </button>
            <button type="button" className="btn btn-outline" onClick={print}>
              <Printer size={16} /> Print
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void copyText(text)}
            >
              <Copy size={16} /> Copy
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => whatsapp(text)}
            >
              <MessageCircle size={16} /> WhatsApp
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm tabular-nums">
              <thead>
                <tr className="border-b border-gray-300 dark:border-gray-600">
                  {head.map((h, i) => (
                    <th
                      key={h}
                      className={`p-2 ${i ? "text-right" : "text-left"}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.rows.map((r) => (
                  <tr
                    key={r.key}
                    className="border-b border-gray-100 dark:border-gray-800"
                  >
                    <td className="p-2">{rowShift(r.key)}</td>
                    {cells(r, other).map((c, i) => (
                      <td key={i} className="p-2 text-right">
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="font-bold">
                  <td className="p-2">Total</td>
                  {cells(m.total, other).map((c, i) => (
                    <td key={i} className="p-2 text-right">
                      {c}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      <details className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
        <summary className="cursor-pointer font-semibold">
          Fill missing shifts from an earlier report
        </summary>
        <div className="mt-3 space-y-3 text-sm">
          <p>
            Paste a Monthly Fuel Sales Report from WhatsApp. Shifts that are
            already saved here are not changed.
          </p>
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            rows={5}
            aria-label="Earlier monthly report"
            className="w-full rounded-lg border border-gray-300 bg-white p-3 dark:border-gray-600 dark:bg-gray-900"
          />
          {pasted.trim() && (
            <p role="status">
              {table.rows.length
                ? `${table.rows.length} shifts found, ${fresh.length} of them not saved yet.`
                : "No shifts found in this text."}
            </p>
          )}
          {table.problems.length > 0 && (
            <div className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
              <p className="font-semibold">Mistakes in the pasted report</p>
              <ul className="ml-5 list-disc">
                {table.problems.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <p>The petrol and diesel figures are used, and added up again.</p>
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!fresh.length}
            onClick={fill}
          >
            Add {fresh.length || ""} shifts
          </button>
        </div>
      </details>
    </section>
  );
}

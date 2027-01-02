/** Payroll months that are closed. Their figures stay as they were paid; a
 * correction needs a reason, is written down, and its difference goes to the
 * payroll that is open. */
import { useState } from "react";
import { Download, Lock, LockOpen, Pencil } from "lucide-react";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  carry,
  changesIn,
  columnLabel,
  differences,
  payOf,
  periodName,
  totalsOf,
  type ClosedPayroll,
} from "@/react-app/lib/payroll-close";
import {
  deductionAmountFor,
  setDeductionAmount,
  setEarningAmount,
  type DeductionType,
} from "@/react-app/lib/payroll-deductions";
import { payrollKey, payrollName } from "@/react-app/lib/team";
import { formatNumber } from "@/react-app/utils/formatUtils";

type Column = {
  id: string;
  label: string;
  get: (row: any) => number;
  set: (row: any, n: number) => any;
};
const day = (iso: string) => new Date(iso).toLocaleString();

export default function ClosedPayrolls({
  closed,
  open,
  live,
  currency,
  types,
  canCorrect,
  onCorrect,
  onReopen,
}: {
  closed: ClosedPayroll[];
  open: { month: number; year: number };
  /** The rows of the open payroll. */
  live: any[];
  currency: string;
  types: { deductions: DeductionType[]; earnings: DeductionType[] };
  canCorrect: boolean;
  onCorrect: (
    c: ClosedPayroll,
    rows: any[],
    reason: string,
    changes: string[],
    carried: ReturnType<typeof differences>,
  ) => Promise<boolean>;
  onReopen: (c: ClosedPayroll, reason: string) => Promise<boolean>;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [reason, setReason] = useState("");
  const [toOpen, setToOpen] = useState(true);
  const [reopening, setReopening] = useState<ClosedPayroll | null>(null);
  const [busy, setBusy] = useState(false);
  const money = (n: number) => formatNumber(n, 2);
  const latest = closed.find((c) => !c.reopened);

  const all = [...types.deductions, ...types.earnings];
  const columnsOf = (c: ClosedPayroll): Column[] => {
    const ids = (kind: "earnings" | "deductions") => {
      const used = c.rows.flatMap((r) => payOf(r)[kind]);
      return [...new Set(used.filter((d) => d.amount).map((d) => d.typeId))];
    };
    return [
      {
        id: "basic",
        label: "Basic pay",
        get: (r) => payOf(r).basic,
        set: (r, n) => ({ ...r, basic_salary: n }),
      },
      ...ids("earnings").map((id) => ({
        id: `e:${id}`,
        label: columnLabel(id, all),
        get: (r: any) =>
          deductionAmountFor(payOf(r).earnings, id, payOf(r).basic),
        set: (r: any, n: number) => ({
          ...r,
          custom_earnings: setEarningAmount(payOf(r).earnings, id, n, "fixed"),
        }),
      })),
      {
        id: "nssf",
        label: "NSSF",
        get: (r) => payOf(r).nssf,
        set: (r, n) => ({ ...r, nssf_amount: n }),
      },
      {
        id: "sha",
        label: "SHA",
        get: (r) => payOf(r).sha,
        set: (r, n) => ({ ...r, sha_amount: n }),
      },
      ...ids("deductions").map((id) => ({
        id: `d:${id}`,
        label: columnLabel(id, all),
        get: (r: any) =>
          deductionAmountFor(payOf(r).deductions, id, payOf(r).basic),
        set: (r: any, n: number) => ({
          ...r,
          custom_deductions: setDeductionAmount(
            payOf(r).deductions,
            id,
            n,
            "fixed",
          ),
        }),
      })),
      {
        id: "advance",
        label: "Advance",
        get: (r) => payOf(r).advance,
        set: (r, n) => ({ ...r, advance_amount: n }),
      },
    ];
  };
  const start = (id: string | null) => {
    setShown(id);
    setEdit(null);
    setReason("");
    setToOpen(true);
  };

  return (
    <div className="space-y-4">
      {!closed.length && (
        <Empty>
          No payroll is closed yet. Press &quot;Close&quot; on the Employees
          page when a month is paid: its figures are then kept here and cannot
          change by mistake.
        </Empty>
      )}
      {closed.map((c) => {
        const t = totalsOf(c.rows);
        const columns = shown === c.id ? columnsOf(c) : [];
        const typed = (row: any, col: Column) =>
          edit?.[`${payrollKey(row)}|${col.id}`];
        const bad =
          !!edit &&
          Object.values(edit).some(
            (v) => !Number.isFinite(Number(v.replace(/,/g, "") || 0)),
          );
        const rows = edit
          ? c.rows.map((row) => {
              const next = columns.reduce((r, col) => {
                const v = typed(row, col);
                const n = Number((v ?? "").replace(/,/g, "") || 0);
                return v === undefined ||
                  !Number.isFinite(n) ||
                  Math.abs(n - col.get(row)) < 0.005
                  ? r
                  : col.set(r, n);
              }, row);
              return next === row ? row : { ...next, net_pay: payOf(next).net };
            })
          : c.rows;
        const changes = edit ? changesIn(c.rows, rows, all) : [];
        const diff = edit ? differences(c.rows, rows) : [];
        const gone = diff.filter(
          (d) => !live.some((r) => payrollKey(r) === d.key),
        );
        const below = rows.filter((r) => payOf(r).net < 0);
        // What the open payroll would be with it.
        const tooMuch = diff.filter((d) => {
          const row = live.find((r) => payrollKey(r) === d.key);
          return (
            toOpen &&
            row &&
            d.amount < 0 &&
            payOf(carry(row, c, d.amount)).net < 0
          );
        });
        return (
          <section
            key={c.id}
            className="card space-y-3"
            aria-label={`Payroll of ${periodName(c)}`}
          >
            <div className="flex flex-wrap items-center gap-3">
              {c.reopened ? (
                <LockOpen size={18} className="text-amber-600" />
              ) : (
                <Lock size={18} className="text-emerald-600" />
              )}
              <div className="min-w-[12rem] flex-1">
                <h3 className="font-semibold">{periodName(c)}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  {c.reopened
                    ? `Open again: ${c.reopened.reason} (${c.reopened.by}). Close it on the Employees page.`
                    : `Closed ${day(c.closedAt)} by ${c.closedBy}`}
                </p>
              </div>
              <p className="text-right text-sm tabular-nums">
                <span className="block font-bold">
                  {currency} {money(t.net)}
                </span>
                {c.rows.length} {c.rows.length === 1 ? "person" : "people"}
              </p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                aria-expanded={shown === c.id}
                onClick={() => start(shown === c.id ? null : c.id)}
              >
                {shown === c.id ? "Hide" : "Show"}
              </button>
            </div>
            {shown === c.id && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[44rem] text-sm tabular-nums">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-700">
                        <th className="p-2 text-left">Who</th>
                        {columns.map((col) => (
                          <th key={col.id} className="p-2 text-right">
                            {col.label}
                          </th>
                        ))}
                        <th className="p-2 text-right">They got</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.rows.map((row, i) => {
                        const net = payOf(rows[i]).net;
                        const was = payOf(row).net;
                        return (
                          <tr
                            key={payrollKey(row)}
                            className="border-b border-gray-100 dark:border-gray-700"
                          >
                            <td className="p-2">{payrollName(row)}</td>
                            {columns.map((col) => (
                              <td key={col.id} className="p-2 text-right">
                                {edit ? (
                                  <input
                                    inputMode="decimal"
                                    aria-label={`${col.label} of ${payrollName(row)}`}
                                    className={`${inputClass} !w-24 text-right`}
                                    value={
                                      typed(row, col) ?? String(col.get(row))
                                    }
                                    onChange={(e) =>
                                      setEdit({
                                        ...edit,
                                        [`${payrollKey(row)}|${col.id}`]:
                                          e.target.value,
                                      })
                                    }
                                  />
                                ) : (
                                  money(col.get(row))
                                )}
                              </td>
                            ))}
                            <td className="p-2 text-right font-bold">
                              {money(net)}
                              {Math.abs(net - was) >= 0.01 && (
                                <span className="block text-xs font-normal text-amber-800 dark:text-amber-300">
                                  was {money(was)}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {edit ? (
                  <form
                    className="space-y-3"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setBusy(true);
                      const ok = await onCorrect(
                        c,
                        rows,
                        reason.trim(),
                        changes,
                        toOpen
                          ? diff.filter(
                              (d) => !gone.some((g) => g.key === d.key),
                            )
                          : [],
                      );
                      setBusy(false);
                      if (ok) {
                        setEdit(null);
                        setReason("");
                      }
                    }}
                  >
                    {diff.length > 0 && (
                      <div className="rounded-lg border border-amber-400 p-3 text-sm">
                        <ul>
                          {diff.map((d) => (
                            <li key={d.key}>
                              {d.name}{" "}
                              {d.amount > 0
                                ? `is still to get ${money(d.amount)}`
                                : `got ${money(-d.amount)} too much`}
                            </li>
                          ))}
                        </ul>
                        <label className="mt-2 flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={toOpen}
                            onChange={(e) => setToOpen(e.target.checked)}
                          />
                          Settle this with the payroll of {periodName(open)}
                        </label>
                        {toOpen && gone.length > 0 && (
                          <p className="mt-1">
                            Not on the payroll any more:{" "}
                            {gone.map((g) => g.name).join(", ")}. Settle this
                            yourself.
                          </p>
                        )}
                        {tooMuch.length > 0 && (
                          <p className="mt-1 text-red-700 dark:text-red-400">
                            The next pay of{" "}
                            {tooMuch.map((d) => d.name).join(", ")} is too small
                            for this.
                          </p>
                        )}
                      </div>
                    )}
                    <Field label="Why is it corrected?">
                      <input
                        className={inputClass}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={
                          busy ||
                          bad ||
                          !changes.length ||
                          !reason.trim() ||
                          below.length > 0
                        }
                      >
                        Save the correction
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => setEdit(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {canCorrect && !c.reopened && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setEdit({})}
                      >
                        <Pencil size={14} /> Correct
                      </button>
                    )}
                    {canCorrect && latest === c && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setReason("");
                          setReopening(c);
                        }}
                      >
                        <LockOpen size={14} /> Open again
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        downloadCsv(`payroll-${c.id}.csv`, [
                          ["Who", ...columns.map((x) => x.label), "They got"],
                          ...c.rows.map((r) => [
                            payrollName(r),
                            ...columns.map((x) => x.get(r)),
                            payOf(r).net,
                          ]),
                          [
                            "Total",
                            ...columns.map((x) =>
                              c.rows.reduce((s, r) => s + x.get(r), 0),
                            ),
                            t.net,
                          ],
                        ])
                      }
                    >
                      <Download size={14} /> CSV
                    </button>
                  </div>
                )}
                {c.audit.length > 0 && (
                  <div className="text-sm">
                    <h4 className="font-semibold">Corrections</h4>
                    <ul className="space-y-2">
                      {[...c.audit].reverse().map((a) => (
                        <li key={a.at}>
                          {day(a.at)}, {a.by}: {a.reason}
                          <ul className="list-disc pl-5 text-gray-600 dark:text-gray-300">
                            {a.changes.map((x) => (
                              <li key={x}>{x}</li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}
      {reopening && (
        <Ask
          title={`Open ${periodName(reopening)} again?`}
          yes="Open again"
          onNo={() => setReopening(null)}
          onYes={async () => {
            if (!reason.trim() || busy) return;
            setBusy(true);
            const ok = await onReopen(reopening, reason.trim());
            setBusy(false);
            if (ok) setReopening(null);
          }}
        >
          <p className="mb-2">
            For a month that was closed too early. Payroll goes back to it, with
            its advances. To change one figure, use Correct.
          </p>
          <Field label="Why?">
            <input
              className={inputClass}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </Ask>
      )}
    </div>
  );
}

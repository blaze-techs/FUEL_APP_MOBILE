/* One month of pay: what it comes to, deductions worked out by law, staff who
 * are missing from Payroll, and closing the month. Nothing changes without a
 * look at it first. */
import {
  CalendarCheck,
  Calculator,
  CheckCircle2,
  TriangleAlert,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Stat } from "@/react-app/components/ui/Bits";
import { useStaff } from "@/react-app/hooks/useStaff";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  CHECKED_ON,
  lawDeductions,
  LEVY_TYPE,
  PAYE_TYPE,
} from "@/react-app/lib/kenya-payroll";
import {
  calcNetPay,
  deductionAmountFor,
  setDeductionAmount,
  type DeductionType,
} from "@/react-app/lib/payroll-deductions";
import { payOf as pay, type PayFlag } from "@/react-app/lib/payroll-close";
import { sameName } from "@/react-app/lib/names";
import { payrollKey, payrollName } from "@/react-app/lib/team";
import { toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function PayRun({
  currency,
  isKenya,
  month,
  year,
  deductionTypes,
  onTypes,
  flags,
  onClose,
}: {
  currency: string;
  isKenya: boolean;
  month: number;
  year: number;
  deductionTypes: DeductionType[];
  onTypes: (types: DeductionType[]) => void;
  /** What to put right, or look at, before the month is closed. */
  flags: PayFlag[];
  /** Keeps the month as it is, then moves to the next one. */
  onClose: () => Promise<boolean>;
}) {
  const { staff, stationId } = useStaff();
  const { data, setData } = useCloudKV<any[]>(
    "payroll_employees",
    stationId,
    [],
  );
  const list = useMemo(
    () => (Array.isArray(data) ? data.filter(Boolean) : []),
    [data],
  );
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const money = (n: number) => formatNumber(n, 2);
  const label = new Date(year, month - 1, 1).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
  const rows = list.map((e) => {
    const p = pay(e);
    const law = lawDeductions(p.gross);
    const now = {
      paye: deductionAmountFor(p.deductions, PAYE_TYPE.id, p.basic),
      levy: deductionAmountFor(p.deductions, LEVY_TYPE.id, p.basic),
    };
    return {
      e,
      key: payrollKey(e),
      name: payrollName(e),
      p,
      law,
      now,
      same:
        Math.abs(p.sha - law.sha) < 0.01 &&
        Math.abs(p.nssf - law.nssf) < 0.01 &&
        Math.abs(now.paye - law.paye) < 0.01 &&
        Math.abs(now.levy - law.housingLevy) < 0.01,
    };
  });
  const sum = (f: (r: (typeof rows)[number]) => number) =>
    rows.reduce((s, r) => s + f(r), 0);
  const wrong = rows.filter((r) => !r.same && r.p.gross > 0);
  const missing = staff.filter((m) => !m.payrollId && m.status !== "suspended");

  const apply = () => {
    const ids = new Set(wrong.filter((r) => !off.has(r.key)).map((r) => r.key));
    onTypes([
      ...deductionTypes,
      ...[PAYE_TYPE, LEVY_TYPE].filter(
        (t) => !deductionTypes.some((x) => x.id === t.id),
      ),
    ]);
    setData((l) =>
      (l || []).map((e) => {
        if (!e || !ids.has(payrollKey(e))) return e;
        const p = pay(e);
        const law = lawDeductions(p.gross);
        const custom = setDeductionAmount(
          setDeductionAmount(p.deductions, PAYE_TYPE.id, law.paye, "fixed"),
          LEVY_TYPE.id,
          law.housingLevy,
          "fixed",
        );
        return {
          ...e,
          sha_amount: law.sha,
          nssf_amount: law.nssf,
          custom_deductions: custom,
          net_pay: calcNetPay({
            basicSalary: p.basic,
            advance: p.advance,
            sha: law.sha,
            nssf: law.nssf,
            customDeductions: custom,
            earnings: p.earnings,
          }),
        };
      }),
    );
    setOpen(false);
    toastSuccess(`Deductions changed for ${ids.size}.`);
  };

  const addMissing = () => {
    setData((l) => [
      ...(l || []),
      ...missing
        .filter(
          (m) =>
            !(l || []).some((e) => sameName("staff", payrollName(e), m.name)),
        )
        .map((m, i) => ({
          id: Date.now() + i,
          first_name: m.name.split(/\s+/)[0],
          last_name: m.name.split(/\s+/).slice(1).join(" "),
          full_name: m.name,
          employee_id: `EMP-${(Date.now() + i).toString(36).toUpperCase()}`,
          role: m.role,
          phone: m.phone,
          email: m.email,
          employment_date: m.joined,
          basic_salary: 0,
          net_pay: 0,
          payment_method: "cash",
        })),
    ]);
    toastSuccess("Added. Enter their basic pay now.");
  };

  return (
    <section className="space-y-3" aria-label={`Pay of ${label}`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={`Pay of ${label}`}
          value={`${currency} ${money(sum((r) => r.p.gross))}`}
          note={`${rows.length} people, with allowances`}
        />
        <Stat
          label="Taken off"
          value={`${currency} ${money(sum((r) => r.p.gross - r.p.net))}`}
        />
        <Stat
          label="They get"
          value={`${currency} ${money(sum((r) => r.p.net))}`}
          tone="good"
        />
        {isKenya && (
          <Stat
            label="You pay on top"
            value={`${currency} ${money(sum((r) => r.law.employer.total))}`}
            note="NSSF, housing levy and NITA"
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isKenya && rows.length > 0 && (
          <button
            type="button"
            className="btn btn-outline"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Calculator size={16} />
            {wrong.length
              ? `Deductions by law (${wrong.length} differ)`
              : "Deductions by law"}
          </button>
        )}
        {missing.length > 0 && (
          <button
            type="button"
            className="btn btn-outline"
            title={missing.map((m) => m.name).join(", ")}
            onClick={addMissing}
          >
            <UserPlus size={16} /> Add {missing.length} from Team Manager
          </button>
        )}
        <button
          type="button"
          className="btn btn-outline"
          disabled={!rows.length || busy}
          onClick={() => setClosing(!closing)}
          aria-expanded={closing}
        >
          <CalendarCheck size={16} /> Close {label}
        </button>
      </div>
      {open && (
        <div className="card space-y-3">
          <p className="text-sm">
            From basic pay with allowances: NSSF 6% up to 108,000, SHA 2.75%
            (300 at least), housing levy 1.5%, then PAYE less 2,400 relief.
            Checked {CHECKED_ON}.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-sm tabular-nums">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  {[
                    "Who",
                    "Pay",
                    "NSSF",
                    "SHA",
                    "Housing levy",
                    "PAYE",
                    "They get now",
                    "By law",
                  ].map((h, i) => (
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
                {rows.map((r) => {
                  const cell = (now: number, law: number) => (
                    <td className="p-2 text-right">
                      {money(law)}
                      {Math.abs(now - law) >= 0.01 && (
                        <span className="block text-xs text-amber-800 dark:text-amber-300">
                          now {money(now)}
                        </span>
                      )}
                    </td>
                  );
                  const net = calcNetPay({
                    basicSalary: r.p.basic,
                    advance: r.p.advance,
                    sha: r.law.sha,
                    nssf: r.law.nssf,
                    customDeductions: setDeductionAmount(
                      setDeductionAmount(
                        r.p.deductions,
                        PAYE_TYPE.id,
                        r.law.paye,
                        "fixed",
                      ),
                      LEVY_TYPE.id,
                      r.law.housingLevy,
                      "fixed",
                    ),
                    earnings: r.p.earnings,
                  });
                  return (
                    <tr
                      key={r.key}
                      className="border-b border-gray-100 dark:border-gray-700"
                    >
                      <td className="p-2">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={r.same}
                            checked={!r.same && !off.has(r.key)}
                            onChange={() =>
                              setOff((s) => {
                                const n = new Set(s);
                                if (!n.delete(r.key)) n.add(r.key);
                                return n;
                              })
                            }
                          />
                          {r.name}
                        </label>
                      </td>
                      <td className="p-2 text-right">{money(r.p.gross)}</td>
                      {cell(r.p.nssf, r.law.nssf)}
                      {cell(r.p.sha, r.law.sha)}
                      {cell(r.now.levy, r.law.housingLevy)}
                      {cell(r.now.paye, r.law.paye)}
                      <td className="p-2 text-right">{money(r.p.net)}</td>
                      <td className="p-2 text-right font-bold">{money(net)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!wrong.some((r) => !off.has(r.key))}
              onClick={apply}
            >
              Use these for {wrong.filter((r) => !off.has(r.key)).length}
            </button>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Ask your accountant about casual workers, a second job, or other
              reliefs.
            </p>
          </div>
        </div>
      )}
      {closing && (
        <div
          className="card space-y-3"
          role="group"
          aria-label={`Close ${label}`}
        >
          <h3 className="font-semibold">Close {label}?</h3>
          {flags.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {flags.map((f) => (
                <li key={f.text} className="flex items-start gap-2">
                  {f.level === "error" ? (
                    <XCircle size={18} className="shrink-0 text-red-600" />
                  ) : (
                    <TriangleAlert
                      size={18}
                      className="shrink-0 text-amber-600"
                    />
                  )}
                  {f.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-sm">
              <CheckCircle2 size={18} className="text-emerald-600" />
              Nothing looks wrong.
            </p>
          )}
          <p className="text-sm">
            The pay of {rows.length} {rows.length === 1 ? "person" : "people"}{" "}
            is kept as it is now and cannot change by mistake. Payroll moves to
            the next month, and the advances start at 0. A later correction
            needs a reason, under Closed months.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || flags.some((f) => f.level === "error")}
              onClick={async () => {
                setBusy(true);
                if (await onClose()) setClosing(false);
                setBusy(false);
              }}
            >
              {busy ? "Closing" : "Close the month"}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setClosing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

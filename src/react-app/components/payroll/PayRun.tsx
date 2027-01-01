/* One month of pay: what it comes to, deductions worked out by law, staff who
 * are missing from Payroll, and closing the month. Nothing changes without a
 * look at it first. */
import { CalendarCheck, Calculator, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Ask, Stat } from "@/react-app/components/ui/Bits";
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
  normalizeCustomDeductions,
  normalizeCustomEarnings,
  resolveEarningAmount,
  setDeductionAmount,
  type DeductionType,
} from "@/react-app/lib/payroll-deductions";
import { payrollKey, payrollName } from "@/react-app/lib/team";
import { toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The figures of a stored employee, whatever spelling it was saved with. */
function pay(e: any) {
  const basic = num(e.basic_salary ?? e.basicSalary);
  const deductions = normalizeCustomDeductions(
    e.custom_deductions ?? e.customDeductions,
  );
  const earnings = normalizeCustomEarnings(e.custom_earnings ?? e.earnings);
  const gross =
    basic + earnings.reduce((s, x) => s + resolveEarningAmount(x, basic), 0);
  const sha = num(e.sha_amount ?? e.sha);
  const nssf = num(e.nssf_amount ?? e.nssf);
  const advance = num(e.advance_amount ?? e.advance);
  return {
    basic,
    gross,
    sha,
    nssf,
    advance,
    deductions,
    earnings,
    net: calcNetPay({
      basicSalary: basic,
      advance,
      sha,
      nssf,
      customDeductions: deductions,
      earnings,
    }),
  };
}

export default function PayRun({
  currency,
  isKenya,
  month,
  year,
  deductionTypes,
  onTypes,
  onClose,
}: {
  currency: string;
  isKenya: boolean;
  month: number;
  year: number;
  deductionTypes: DeductionType[];
  onTypes: (types: DeductionType[]) => void;
  /** Keeps every payslip, then moves to the next month. */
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
      ...missing.map((m, i) => ({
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
          onClick={() => setClosing(true)}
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
        <Ask
          title={`Close ${label}?`}
          yes="Close the month"
          onNo={() => setClosing(false)}
          onYes={async () => {
            setClosing(false);
            setBusy(true);
            const ok = await onClose();
            if (ok) {
              // An advance belongs to one month.
              setData((l) =>
                (l || []).map((e) =>
                  e && num(e.advance_amount ?? e.advance)
                    ? {
                        ...e,
                        advance_amount: 0,
                        net_pay: pay({ ...e, advance_amount: 0 }).net,
                      }
                    : e,
                ),
              );
              toastSuccess(`${label} is closed. Its payslips are in Payslips.`);
            }
            setBusy(false);
          }}
        >
          The payslips of {rows.length} people are kept as they are now, Payroll
          moves to the next month, and the advances start at 0.
        </Ask>
      )}
    </section>
  );
}

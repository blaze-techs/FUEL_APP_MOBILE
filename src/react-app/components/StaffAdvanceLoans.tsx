/* Advances and loans to staff, and taking them back from the pay. Kept in
 * `staff_loans`; what is taken this month goes in the Advance column. */
import { Download, HandCoins, Trash2, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  navigateToTab,
  type ExpensePrefill,
} from "@/react-app/lib/mpesa-integration-service";
import {
  calcNetPay,
  normalizeCustomDeductions,
  normalizeCustomEarnings,
} from "@/react-app/lib/payroll-deductions";
import { payrollKey, payrollName } from "@/react-app/lib/team";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

interface Loan {
  id: string;
  employeeId: string;
  employeeName: string;
  principal: number;
  repayments: Array<{
    id: string;
    date: string;
    amount: number;
    /** "2027-01": taken from the pay of that month. */
    payMonth?: string;
  }>;
  status: "active" | "settled";
  date: string;
  /** To take every month. */
  monthly?: number;
  reason?: string;
}
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const newId = () =>
  `ln_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const leftOf = (l: Loan) =>
  Math.max(
    0,
    Math.round(
      (num(l.principal) -
        (Array.isArray(l.repayments) ? l.repayments : []).reduce(
          (s, r) => s + num(r.amount),
          0,
        )) *
        100,
    ) / 100,
  );

export default function StaffAdvanceLoans({
  month,
  year,
}: {
  month: number;
  year: number;
}) {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol(currentStation?.currency);
  const money = (n: number) => `${currency} ${formatNumber(n, 2)}`;
  const { data: staff, setData: setStaff } = useCloudKV<any[]>(
    "payroll_employees",
    stationId,
    [],
  );
  const { data, setData: setLoans } = useCloudKV<Loan[]>(
    "staff_loans",
    stationId,
    [],
  );
  const loans = useMemo(
    () => (Array.isArray(data) ? data.filter(Boolean) : []),
    [data],
  );
  const people = (Array.isArray(staff) ? staff.filter(Boolean) : []).map(
    (e) => ({ id: payrollKey(e), name: payrollName(e) }),
  );
  const payMonth = `${year}-${String(month).padStart(2, "0")}`;
  const blank = { who: "", amount: "", monthly: "", reason: "" };
  const [form, setForm] = useState(blank);
  const [paid, setPaid] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<Loan | null>(null);

  const open = loans.filter((l) => leftOf(l) > 0);
  const given = loans.reduce((s, l) => s + num(l.principal), 0);
  const left = open.reduce((s, l) => s + leftOf(l), 0);

  const give = () => {
    const amount = num(form.amount.replace(/,/g, ""));
    const monthly = num(form.monthly.replace(/,/g, ""));
    const who = people.find((p) => p.id === form.who);
    if (!who) return toastError("Choose the person.");
    if (!(amount > 0)) return toastError("Enter the amount.");
    setLoans((l) => [
      {
        id: newId(),
        employeeId: who.id,
        employeeName: who.name,
        principal: amount,
        repayments: [],
        status: "active",
        date: todayLocalISO(),
        monthly: Math.min(monthly > 0 ? monthly : amount, amount),
        reason: form.reason.trim(),
      },
      ...(l || []),
    ]);
    setForm(blank);
    toastSuccess(`${money(amount)} given to ${who.name}.`);
  };
  const repay = (l: Loan, amount: number, fromPay?: boolean) => {
    const left = leftOf(l);
    if (!(amount > 0)) return toastError("Enter the amount paid back.");
    if (amount > left + 0.001)
      return toastError(`Only ${money(left)} is left.`);
    setLoans((list) =>
      (list || []).map((x) =>
        x.id === l.id
          ? {
              ...x,
              repayments: [
                ...(x.repayments || []),
                {
                  id: newId(),
                  date: todayLocalISO(),
                  amount,
                  ...(fromPay && { payMonth }),
                },
              ],
              status: amount >= left - 0.001 ? "settled" : "active",
            }
          : x,
      ),
    );
    setPaid({ ...paid, [l.id]: "" });
    return true;
  };
  const takeFromPay = (l: Loan) => {
    const amount = Math.min(l.monthly || leftOf(l), leftOf(l));
    if ((l.repayments || []).some((r) => r.payMonth === payMonth)) return;
    if (!people.some((p) => p.id === l.employeeId))
      return toastError(`${l.employeeName} is not in Payroll any more.`);
    if (!repay(l, amount, true)) return;
    setStaff((list) =>
      (list || []).map((e) => {
        if (!e || payrollKey(e) !== l.employeeId) return e;
        const advance = num(e.advance_amount ?? e.advance) + amount;
        return {
          ...e,
          advance_amount: advance,
          net_pay: calcNetPay({
            basicSalary: num(e.basic_salary ?? e.basicSalary),
            advance,
            sha: num(e.sha_amount ?? e.sha),
            nssf: num(e.nssf_amount ?? e.nssf),
            customDeductions: normalizeCustomDeductions(
              e.custom_deductions ?? e.customDeductions,
            ),
            earnings: normalizeCustomEarnings(e.custom_earnings ?? e.earnings),
          }),
        };
      }),
    );
    toastSuccess(
      `${money(amount)} comes off the pay of ${l.employeeName} for ${payMonth}.`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Given" value={money(given)} />
        <Stat label="Paid back" value={money(given - left)} tone="good" />
        <Stat
          label="Still to come back"
          value={money(left)}
          note={`${open.length} open`}
          tone={left ? "warn" : "good"}
        />
      </div>
      <form
        className="card space-y-3"
        aria-label="New advance"
        onSubmit={(e) => {
          e.preventDefault();
          give();
        }}
      >
        <h3 className="flex items-center gap-2 font-semibold">
          <HandCoins size={18} className="text-amber-600 dark:text-amber-400" />
          Give an advance
        </h3>
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Person">
            <select
              className={inputClass}
              value={form.who}
              onChange={(e) => setForm({ ...form, who: e.target.value })}
            >
              <option value="">Choose</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={`Amount (${currency})`}>
            <input
              inputMode="decimal"
              className={inputClass}
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </Field>
          <Field
            label="To take back a month"
            hint="Empty: all of it from the next pay."
          >
            <input
              inputMode="decimal"
              className={inputClass}
              value={form.monthly}
              onChange={(e) => setForm({ ...form, monthly: e.target.value })}
            />
          </Field>
          <Field label="What for">
            <input
              className={inputClass}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </Field>
        </div>
        <button type="submit" className="btn btn-primary">
          Give advance
        </button>
      </form>
      <div className="card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">Advances</h3>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={!loans.length}
            onClick={() =>
              downloadCsv(`staff-advances-${todayLocalISO()}.csv`, [
                ["Given on", "Who", "Given", "Paid back", "Left", "What for"],
                ...loans.map((l) => [
                  l.date,
                  l.employeeName,
                  l.principal,
                  num(l.principal) - leftOf(l),
                  leftOf(l),
                  l.reason,
                ]),
              ])
            }
          >
            <Download size={14} /> CSV
          </button>
        </div>
        {loans.length === 0 ? (
          <Empty>No advances yet.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {[...open, ...loans.filter((l) => !leftOf(l))].map((l) => {
              const left = leftOf(l);
              const taken = (l.repayments || []).some(
                (r) => r.payMonth === payMonth,
              );
              return (
                <li key={l.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-[10rem] flex-1">
                      <span className="font-medium">{l.employeeName}</span>
                      <span className="block text-sm text-gray-600 dark:text-gray-300">
                        {[
                          `${money(num(l.principal))} on ${l.date}`,
                          l.reason,
                          l.monthly && left
                            ? `${money(l.monthly)} a month`
                            : "",
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                    <span
                      className={`font-bold tabular-nums ${left ? "text-amber-800 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-400"}`}
                    >
                      {left ? `${money(left)} left` : "Paid back"}
                    </span>
                    <button
                      type="button"
                      className="p-2 text-red-600"
                      aria-label={`Delete the advance of ${l.employeeName}`}
                      onClick={() => setRemoving(l)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  {left > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={taken}
                        onClick={() => takeFromPay(l)}
                      >
                        <Wallet size={14} />
                        {taken
                          ? `Taken from the pay of ${payMonth}`
                          : `Take ${money(Math.min(l.monthly || left, left))} from this pay`}
                      </button>
                      <input
                        aria-label={`Paid back by ${l.employeeName}`}
                        inputMode="decimal"
                        placeholder="Paid back in cash"
                        className={`${inputClass} !w-44`}
                        value={paid[l.id] || ""}
                        onChange={(e) =>
                          setPaid({ ...paid, [l.id]: e.target.value })
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={!paid[l.id]}
                        onClick={() => {
                          if (repay(l, num(paid[l.id].replace(/,/g, ""))))
                            toastSuccess("Written down.");
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="px-2 text-sm underline"
                        onClick={() =>
                          navigateToTab("expenses", {
                            category: "salaries",
                            amount: num(l.principal),
                            description: `Advance to ${l.employeeName}`,
                            reference: l.id,
                          } satisfies ExpensePrefill)
                        }
                      >
                        Put in Expenses
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {removing && (
        <Ask
          title="Delete this advance?"
          yes="Delete advance"
          onNo={() => setRemoving(null)}
          onYes={() => {
            setLoans((l) => (l || []).filter((x) => x.id !== removing.id));
            setRemoving(null);
          }}
        >
          {removing.employeeName}, {money(num(removing.principal))}
          {leftOf(removing) > 0 &&
            `, with ${money(leftOf(removing))} still to come back`}
          .
        </Ask>
      )}
    </div>
  );
}

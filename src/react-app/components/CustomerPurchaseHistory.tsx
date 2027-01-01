/* Everything one customer bought and paid, from every tab that keeps it. */
import { Download, History } from "lucide-react";
import { useMemo, useState } from "react";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  useCreditBook,
  useCustomerDebts,
} from "@/react-app/hooks/useCreditBook";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { todayLocalISO } from "@/react-app/lib/dates";
import { statementSheets } from "@/react-app/lib/delivery-ledger";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  posItemLitres,
  posPaymentMethod,
  posSaleDate,
  recordDay,
} from "@/react-app/lib/record-fields";
import { useLoyalty } from "@/react-app/lib/useLoyalty";
import { formatNumber } from "@/react-app/utils/formatUtils";

interface Row {
  date: string;
  from: "Till" | "Credit account" | "Fuel statement" | "Invoice" | "Points";
  what: string;
  /** Negative for a payment. Points have none. */
  amount: number | null;
  litres: number;
  /** Billed or on account elsewhere, so not added to the total again. */
  repeat?: boolean;
}

export default function CustomerPurchaseHistory() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const currency = getCurrencySymbol();
  const { data: sales } = useCloudKV<any[]>(
    "pos_transactions",
    currentStation?.id,
    [],
  );
  const { accounts, entries } = useCreditBook();
  const { customers, debts } = useCustomerDebts();
  const { customers: members, transactions } = useLoyalty(currentStation?.id);
  const [name, setName] = useState("");
  const [source, setSource] = useState("all");

  const names = useMemo(() => {
    const out: string[] = [];
    const add = (n?: string) => {
      const t = String(n || "").trim();
      if (t && !out.some((x) => sameCustomer(x, t))) out.push(t);
    };
    customers.forEach((c) => add(c.name));
    members.forEach((m) => add(m.name));
    (Array.isArray(sales) ? sales : []).forEach((t) => add(t?.customerName));
    return out.sort((a, b) => a.localeCompare(b));
  }, [customers, members, sales]);

  const rows = useMemo<Row[]>(() => {
    if (!name.trim()) return [];
    const mine = (n: unknown) => sameCustomer(n, name);
    const out: Row[] = [];
    for (const t of Array.isArray(sales) ? sales : [])
      if (mine(t?.customerName || t?.customer))
        out.push({
          date: posSaleDate(t),
          from: "Till",
          what: `${
            (t.items || [])
              .map((i: any) => i?.name)
              .filter(Boolean)
              .join(", ") || "Sale"
          }, ${posPaymentMethod(t) === "credit" ? "on account" : posPaymentMethod(t)}`,
          amount: Number(t.total) || 0,
          litres: (t.items || []).reduce(
            (s: number, i: any) => s + posItemLitres(i),
            0,
          ),
        });
    const ids = new Set(
      accounts.filter((a) => mine(a.customerName)).map((a) => a.id),
    );
    const tillIds = new Set(
      (Array.isArray(sales) ? sales : []).map((t) => t?.id),
    );
    for (const t of entries)
      if (ids.has(t.accountId))
        out.push({
          date: t.date || t.createdAt || "",
          from: "Credit account",
          what:
            t.description || (t.type === "payment" ? "Payment" : "Purchase"),
          amount: t.type === "payment" ? -t.amount : t.amount,
          litres: tillIds.has(t.sourceId) ? 0 : t.litres || 0,
          repeat: tillIds.has(t.sourceId),
        });
    for (const s of statementSheets(state))
      if (mine(s.name))
        for (const r of s.sheet.rows)
          if (Number(r.amount))
            out.push({
              date: r.date,
              from: "Fuel statement",
              what: [r.reg, r.fuel].filter(Boolean).join(", "),
              amount: Number(r.amount),
              litres: Number(r.amount) > 0 ? Number(r.litres) || 0 : 0,
            });
    for (const [no, inv] of Object.entries(state.invoices || {}) as [
      string,
      any,
    ][])
      if (inv && inv.status !== "void" && mine(inv.customer?.name))
        out.push({
          date: inv.date,
          from: "Invoice",
          what: `${no}, ${inv.status === "paid" ? "paid" : "not paid"}`,
          amount: Number(inv.totalAmount) || 0,
          litres: 0,
          // An invoice bills fuel that is mostly listed above already.
          repeat: true,
        });
    const memberIds = new Set(
      members.filter((m) => mine(m.name)).map((m) => m.id),
    );
    for (const t of transactions)
      if (memberIds.has(t.customerId))
        out.push({
          date: t.processedAt,
          from: "Points",
          what: `${t.description} (${t.points > 0 ? "+" : ""}${t.points})`,
          amount: null,
          litres: 0,
        });
    return out.sort((a, b) =>
      recordDay(b.date).localeCompare(recordDay(a.date)),
    );
  }, [name, sales, accounts, entries, state, members, transactions]);

  const shown = rows.filter((r) => source === "all" || r.from === source);
  const bought = rows.filter((r) => !r.repeat && (r.amount || 0) > 0);
  const paid = rows.filter((r) => !r.repeat && (r.amount || 0) < 0);
  const owes = debts.find((d) => sameCustomer(d.name, name))?.owed || 0;
  const sum = (list: Row[]) => list.reduce((s, r) => s + (r.amount || 0), 0);

  return (
    <section className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <History size={18} /> Purchase history
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Till sales, credit account, fuel statement, invoices and points of one
          customer.
        </p>
      </div>
      <div className="card grid items-end gap-3 sm:grid-cols-3">
        <Field label="Customer">
          <input
            className={inputClass}
            list="history-customers"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <datalist id="history-customers">
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </Field>
        <Field label="Show">
          <select
            className={inputClass}
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="all">Everything</option>
            {[
              "Till",
              "Credit account",
              "Fuel statement",
              "Invoice",
              "Points",
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(
              `history-${name.trim().replace(/\s+/g, "-")}-${todayLocalISO()}.csv`,
              [
                ["Date", "From", "Details", "Litres", "Amount"],
                ...shown.map((r) => [
                  recordDay(r.date),
                  r.from,
                  r.what,
                  r.litres || "",
                  r.amount ?? "",
                ]),
              ],
            )
          }
        >
          <Download size={16} /> CSV
        </button>
      </div>
      {!name.trim() ? (
        <Empty>Choose a customer to see what they bought.</Empty>
      ) : rows.length === 0 ? (
        <Empty>Nothing is recorded for {name}.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Bought"
              value={`${currency} ${formatNumber(sum(bought), 2)}`}
              note={`${bought.length} times`}
            />
            <Stat
              label="Litres"
              value={formatNumber(
                rows.reduce((s, r) => s + r.litres, 0),
                2,
              )}
            />
            <Stat
              label="Paid off"
              value={`${currency} ${formatNumber(-sum(paid), 2)}`}
            />
            <Stat
              label="Owes now"
              value={`${currency} ${formatNumber(Math.max(0, owes), 2)}`}
              tone={owes > 0 ? "warn" : "good"}
            />
          </div>
          <div className="card max-h-[32rem] overflow-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-gray-300 text-left dark:border-gray-600">
                  <th className="p-2">Date</th>
                  <th className="p-2">From</th>
                  <th className="p-2">Details</th>
                  <th className="p-2 text-right">Litres</th>
                  <th className="p-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {shown.map((r, i) => (
                  <tr
                    key={i}
                    className="border-b border-gray-100 dark:border-gray-800"
                  >
                    <td className="whitespace-nowrap p-2">
                      {recordDay(r.date)}
                    </td>
                    <td className="p-2">{r.from}</td>
                    <td className="p-2">{r.what}</td>
                    <td className="p-2 text-right">
                      {r.litres ? formatNumber(r.litres, 2) : ""}
                    </td>
                    <td
                      className={`p-2 text-right ${(r.amount || 0) < 0 ? "text-emerald-700 dark:text-emerald-400" : ""}`}
                    >
                      {r.amount === null ? "" : formatNumber(r.amount, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

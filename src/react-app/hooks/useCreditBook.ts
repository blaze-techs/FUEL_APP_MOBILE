/**
 * The credit accounts and their entries, for every screen that shows or
 * changes them: Credit Management, the till, fleet cards, payments and reports.
 */
import { useCallback, useMemo } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import { balanceOf } from "@/react-app/lib/invoices";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  addEntry,
  BUCKETS,
  agingOf,
  removeEntry,
  type AccountAging,
  type LedgerAccount,
  type NewEntry,
} from "@/react-app/lib/customer-ledger";
import type { StatementTxn } from "@/react-app/lib/credit-statement";
import { namesOf, sameCustomer } from "@/react-app/lib/customer-records";
import {
  isDeliverySale,
  statementSheets,
} from "@/react-app/lib/delivery-ledger";
import { rightName } from "@/react-app/lib/names";
import { useNamesVersion } from "@/react-app/hooks/useNames";
import { recordDay } from "@/react-app/lib/record-fields";
import { todayLocalISO } from "@/react-app/lib/dates";
import type { CreditMove } from "@/react-app/lib/fuel-sales";

export interface CreditAccount extends LedgerAccount {
  customerName: string;
  otherNames?: string[];
  phone: string;
  email?: string;
  vehicleReg: string;
  creditLimit: number;
  balanceUsed: number;
  status: "active" | "suspended" | "blacklisted";
  paymentTerms: number;
  lastPayment: string;
  totalPayments: number;
  totalPurchases: number;
  notes: string;
  createdDate: string;
}

export interface CreditEntry extends StatementTxn {
  recordedBy?: string;
  litres?: number;
  fuel?: string;
  method?: string;
  sourceId?: string;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Older and uploaded accounts may miss fields. */
const fullAccount = (a: any): CreditAccount => ({
  ...a,
  customerName: a.customerName || a.name || "",
  phone: a.phone || "",
  vehicleReg: a.vehicleReg || "",
  creditLimit: num(a.creditLimit),
  balanceUsed: num(a.balanceUsed ?? a.balance),
  status: a.status || "active",
  paymentTerms: num(a.paymentTerms),
  lastPayment: a.lastPayment || "",
  totalPayments: num(a.totalPayments),
  totalPurchases: num(a.totalPurchases),
  notes: a.notes || "",
  createdDate: a.createdDate || "",
});

export function useCreditBook() {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const stationId = currentStation?.id;
  const { data: rawAccounts, setData: setAccounts } = useCloudKV<
    CreditAccount[]
  >("credit_accounts", stationId, []);
  const { data: rawEntries, setData: setEntries } = useCloudKV<CreditEntry[]>(
    "credit_transactions",
    stationId,
    [],
  );
  // A new list when two names became one, so that all below is worked out again.
  const spelling = useNamesVersion();
  const accounts = useMemo(
    () =>
      (Array.isArray(rawAccounts) ? rawAccounts : [])
        .filter((a) => a?.id)
        .map(fullAccount),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawAccounts, spelling],
  );
  const entries = useMemo(
    () =>
      (Array.isArray(rawEntries) ? rawEntries : [])
        .filter((t) => t?.id)
        .map((t) => ({ ...t, amount: num(t.amount) })),
    [rawEntries],
  );
  const by = user?.name || user?.email?.split("@")[0] || "System";

  const record = useCallback(
    (accountId: string, entry: NewEntry): boolean => {
      let added = false;
      setEntries((txns) => {
        const next = addEntry([], txns || [], accountId, {
          recordedBy: by,
          ...entry,
        });
        added = next.added;
        return next.txns;
      });
      if (added)
        setAccounts(
          (list) => addEntry(list || [], [], accountId, entry).accounts,
        );
      return added;
    },
    [by, setAccounts, setEntries],
  );

  const remove = useCallback(
    (entry: CreditEntry) => {
      setAccounts(
        (list) => removeEntry(list || [], [entry], entry.id).accounts,
      );
      setEntries((txns) => (txns || []).filter((t) => t.id !== entry.id));
    },
    [setAccounts, setEntries],
  );

  const aging = useMemo(() => {
    const today = todayLocalISO();
    return new Map<string, AccountAging>(
      accounts.map((a) => [a.id, agingOf(a, entries, today)]),
    );
  }, [accounts, entries]);

  return { accounts, entries, aging, setAccounts, setEntries, record, remove };
}

export interface CustomerDebt {
  name: string;
  phone: string;
  email: string;
  /** Owed on the credit account. */
  credit: number;
  /** Owed on the Fuel Statement sheet. */
  statement: number;
  /** What is left of unpaid invoices. Shown, not added: they may bill the same fuel. */
  invoices: number;
  owed: number;
  overdue: number;
  oldestDays: number;
  /** What is owed, by age. */
  buckets: AccountAging["buckets"];
  accountId?: string;
}

function addAge(d: CustomerDebt, age: AccountAging) {
  d.overdue += age.overdue;
  d.oldestDays = Math.max(d.oldestDays, age.oldestDays);
  for (const b of BUCKETS) d.buckets[b] += age.buckets[b];
}

/** Everyone who owes money, from every place where debts are kept. */
export function useCustomerDebts() {
  const { state } = useFuel();
  const { accounts, entries, aging } = useCreditBook();
  const names = useNamesVersion();

  return useMemo(() => {
    const list: CustomerDebt[] = [];
    // A statement or invoice under another spelling is the same customer.
    const spelled = accounts.filter((a) => a.otherNames?.length);
    const find = (written: string) => {
      const name =
        spelled.find((a) => namesOf(a).some((x) => sameCustomer(x, written)))
          ?.customerName || rightName("customer", written);
      let d = list.find((x) => sameCustomer(x.name, name));
      if (!d) {
        d = {
          name: name.trim(),
          phone: "",
          email: "",
          credit: 0,
          statement: 0,
          invoices: 0,
          owed: 0,
          overdue: 0,
          oldestDays: 0,
          buckets: { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 },
        };
        list.push(d);
      }
      return d;
    };
    const moves: CreditMove[] = entries.map((t) => ({
      date: t.date || t.createdAt || "",
      amount: t.type === "purchase" ? t.amount : -t.amount,
    }));
    for (const a of accounts) {
      if (!a.customerName) continue;
      const d = find(a.customerName);
      d.credit += a.balanceUsed;
      d.phone ||= a.phone;
      d.email ||= a.email || "";
      d.accountId ??= a.id;
      const age = aging.get(a.id);
      if (age) addAge(d, age);
    }
    for (const c of Object.values(state.clients || {}) as any[]) {
      const name = c?.name || c?.deliveredTo;
      if (!name || !(c.phone || c.email)) continue;
      const d = find(name);
      d.phone ||= c.phone || "";
      d.email ||= c.email || "";
    }
    for (const { name, sheet: ledger } of statementSheets(state)) {
      const d = find(name);
      d.statement += ledger.totals.balanceDue;
      const sheetAging = agingOf(
        {
          id: "sheet",
          paymentTerms:
            accounts.find((a) => a.id === d.accountId)?.paymentTerms || 30,
          balanceUsed: ledger.totals.balanceDue,
        },
        ledger.rows.map((r, i) => ({
          id: String(i),
          accountId: "sheet",
          type: Number(r.amount) < 0 ? "payment" : "purchase",
          amount: Math.abs(Number(r.amount) || 0),
          date: r.date,
        })),
        todayLocalISO(),
      );
      addAge(d, sheetAging);
      // Debt brought over from an older sheet was sold in an earlier period.
      for (const r of ledger.rows)
        if (recordDay(r.date) && (isDeliverySale(r) || Number(r.amount) < 0))
          moves.push({ date: r.date, amount: Number(r.amount) });
    }
    for (const inv of Object.values(state.invoices || {}) as any[]) {
      if (!inv || inv.status === "paid" || inv.status === "void") continue;
      const name = inv.customer?.name || inv.customerName;
      if (!name) continue;
      const d = find(name);
      d.invoices += balanceOf(inv);
      d.phone ||= inv.customer?.phone || "";
    }
    for (const d of list) d.owed = d.credit + d.statement;
    const debts = list
      .filter((d) => d.owed > 0.005 || d.invoices > 0.005)
      .sort((a, b) => b.owed - a.owed || b.invoices - a.invoices);
    return {
      customers: list,
      debts,
      total: debts.reduce((s, d) => s + Math.max(0, d.owed), 0),
      overdue: debts.reduce((s, d) => s + d.overdue, 0),
      moves,
    };
  }, [
    names,
    accounts,
    entries,
    aging,
    state.clients,
    state.deliveredTo,
    state.deliveryData,
    state.invoices,
  ]);
}

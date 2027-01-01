/**
 * What customers owe, worked out once.
 *
 * Credit Accounts, Aging, Statements, Reminders and the notifications each had
 * their own idea of "balance" and "overdue" (days since the last payment, days
 * since the last purchase, or a figure typed by hand). Payments settle the
 * oldest purchases first; what is left of a purchase is overdue once it is
 * older than the account's payment terms.
 */
import {
  buildStatement,
  type StatementTxn,
} from "@/react-app/lib/credit-statement";
import {
  creditBalance,
  parseRecordDate,
  recordDay,
} from "@/react-app/lib/record-fields";

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface LedgerAccount {
  id: string;
  customerName?: string;
  name?: string;
  phone?: string;
  vehicleReg?: string;
  creditLimit?: number;
  balanceUsed?: number;
  paymentTerms?: number;
  status?: string;
  createdDate?: string;
  lastPayment?: string;
  totalPayments?: number;
  totalPurchases?: number;
}

export const BUCKETS = ["0-30", "31-60", "61-90", "90+"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface AccountAging {
  balance: number;
  /** What the listed purchases and payments come to. */
  ledger: number;
  /** Balance not explained by them, for example carried over from a book. */
  unlisted: number;
  buckets: Record<Bucket, number>;
  /** Older than the payment terms. */
  overdue: number;
  /** Age of the oldest unpaid part, in days. */
  oldestDays: number;
}

const daysBetween = (day: string, today: string) =>
  Math.max(
    0,
    Math.round(
      (parseRecordDate(today).getTime() - parseRecordDate(day).getTime()) /
        86400000,
    ),
  );

export function agingOf(
  account: LedgerAccount,
  txns: StatementTxn[],
  today: string,
): AccountAging {
  const s = buildStatement(txns, account.id, "", "");
  const balance = r2(creditBalance(account));
  const unlisted = r2(balance - s.closing);
  const debts = s.rows
    .filter((r) => r.delta > 0)
    .map((r) => ({ day: recordDay(r.date || r.createdAt), left: r.delta }));
  let paid = s.payments;
  if (unlisted > 0)
    debts.unshift({
      day: recordDay(account.createdDate) || debts[0]?.day || today,
      left: unlisted,
    });
  else paid -= unlisted;
  const buckets: AccountAging["buckets"] = {
    "0-30": 0,
    "31-60": 0,
    "61-90": 0,
    "90+": 0,
  };
  const terms = num(account.paymentTerms);
  let overdue = 0;
  let oldestDays = 0;
  for (const d of debts) {
    const covered = Math.min(paid, d.left);
    paid -= covered;
    const left = r2(d.left - covered);
    if (left <= 0) continue;
    const days = d.day ? daysBetween(d.day, today) : 0;
    oldestDays = Math.max(oldestDays, days);
    const b =
      days <= 30 ? "0-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";
    buckets[b] = r2(buckets[b] + left);
    if (days > terms) overdue = r2(overdue + left);
  }
  return {
    balance,
    ledger: r2(s.closing),
    unlisted,
    buckets,
    overdue,
    oldestDays,
  };
}

export interface NewEntry {
  type: "purchase" | "payment";
  amount: number;
  description: string;
  /** ISO time, or a day. Now when left out. */
  date?: string;
  recordedBy?: string;
  litres?: number;
  fuel?: string;
  method?: string;
  /** The till sale, M-PESA payment or card use it came from. */
  sourceId?: string;
}

/** One purchase or payment, and the account totals that go with it. */
export function addEntry<A extends LedgerAccount, T extends StatementTxn>(
  accounts: A[],
  txns: T[],
  accountId: string,
  entry: NewEntry,
): { accounts: A[]; txns: T[]; added: boolean } {
  const same = (t: any) =>
    entry.sourceId && t.sourceId === entry.sourceId && t.type === entry.type;
  if (!(entry.amount > 0) || txns.some(same))
    return { accounts, txns, added: false };
  const date = entry.date || new Date().toISOString();
  const row = {
    ...entry,
    amount: r2(entry.amount),
    date,
    id: `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    accountId,
    recordedBy: entry.recordedBy || "System",
  } as unknown as T;
  return {
    added: true,
    txns: [row, ...txns],
    accounts: accounts.map((a) =>
      a.id === accountId ? moved(a, entry, 1) : a,
    ),
  };
}

/** Take an entry out again, with its effect on the account. */
export function removeEntry<A extends LedgerAccount, T extends StatementTxn>(
  accounts: A[],
  txns: T[],
  entryId: string,
): { accounts: A[]; txns: T[] } {
  const t = txns.find((x) => x.id === entryId);
  if (!t) return { accounts, txns };
  return {
    txns: txns.filter((x) => x.id !== entryId),
    accounts: accounts.map((a) =>
      a.id === t.accountId
        ? moved(
            a,
            {
              type: t.type === "purchase" ? "purchase" : "payment",
              amount: t.amount,
            },
            -1,
          )
        : a,
    ),
  };
}

function moved<A extends LedgerAccount>(
  a: A,
  e: Pick<NewEntry, "type" | "amount" | "date">,
  sign: 1 | -1,
): A {
  const by = sign * e.amount;
  const purchase = e.type === "purchase";
  return {
    ...a,
    // Below zero is money the customer has paid ahead. Cutting it off at zero
    // made the account differ from its own statement.
    balanceUsed: r2(creditBalance(a) + (purchase ? by : -by)),
    totalPurchases: r2(num(a.totalPurchases) + (purchase ? by : 0)),
    totalPayments: r2(num(a.totalPayments) + (purchase ? 0 : by)),
    ...(!purchase && sign === 1
      ? { lastPayment: recordDay(e.date || new Date().toISOString()) }
      : {}),
  };
}

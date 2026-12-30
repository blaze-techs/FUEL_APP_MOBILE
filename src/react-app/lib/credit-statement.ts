/**
 * Period statement for one credit account.
 *
 * `from`/`to` are calendar days, compared by local day: a transaction stored as
 * "2026-12-30T14:05:00Z" belongs to 30 Dec, and comparing the raw strings
 * dropped the whole last day. The opening balance carries everything before
 * `from`, so the closing figure is what the customer owes at `to`.
 */
import { recordDay } from "@/react-app/lib/record-fields";

export interface StatementTxn {
  id: string;
  accountId: string;
  type: string;
  amount: number;
  description?: string;
  date?: string;
  createdAt?: string;
}

export function buildStatement<T extends StatementTxn>(
  transactions: T[],
  accountId: string,
  from: string,
  to: string,
) {
  const mine = transactions
    .filter((t) => t.accountId === accountId)
    .map((t) => ({
      t,
      at: t.date || t.createdAt || "",
      delta: t.type === "purchase" ? t.amount : -t.amount,
    }))
    .sort((a, b) => a.at.localeCompare(b.at));

  let opening = 0;
  let running = 0;
  let purchases = 0;
  let payments = 0;
  const rows: Array<T & { delta: number; balance: number }> = [];
  for (const { t, at, delta } of mine) {
    const day = recordDay(at);
    if (to && day > to) continue;
    running += delta;
    if (from && day < from) {
      opening = running;
      continue;
    }
    if (delta >= 0) purchases += t.amount;
    else payments += t.amount;
    rows.push({ ...t, delta, balance: running });
  }
  return { opening, rows, purchases, payments, closing: running };
}

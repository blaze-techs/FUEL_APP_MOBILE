/**
 * Every place where a name is written down, and how to write another one
 * there. Nothing here saves: hooks/useNames does, and keeps what it needs to
 * take a correction back.
 */
import { recalculateLedger } from "@/react-app/lib/delivery-ledger";
import type { NameKind, SeenName } from "@/react-app/lib/names";
import { recordDay } from "@/react-app/lib/record-fields";

type Row = Record<string, any>;
interface Place {
  key: string;
  where: string;
  /** Field, kind, and whether the station set this name up here itself. */
  fields: Array<[field: string, kind: NameKind, own?: "own"]>;
}

/** Lists of records kept under a key of their own. */
export const PLACES: Place[] = [
  {
    key: "credit_accounts",
    where: "credit accounts",
    fields: [
      ["customerName", "customer", "own"],
      ["vehicleReg", "vehicle"],
    ],
  },
  {
    key: "loyalty_customers",
    where: "loyalty members",
    fields: [["name", "customer", "own"]],
  },
  {
    key: "pos_transactions",
    where: "till sales",
    fields: [["customerName", "customer"]],
  },
  {
    key: "quotations",
    where: "quotations",
    fields: [["customerName", "customer"]],
  },
  {
    key: "custom_receipts",
    where: "receipts",
    fields: [["customerName", "customer"]],
  },
  {
    key: "customer_price_lists",
    where: "agreed prices",
    fields: [["customer", "customer"]],
  },
  {
    key: "customer_complaints",
    where: "complaints",
    fields: [["customer", "customer"]],
  },
  {
    key: "punch_cards",
    where: "punch cards",
    fields: [["customerName", "customer"]],
  },
  {
    key: "scheduled_debt_reminders",
    where: "planned reminders",
    fields: [["customerName", "customer"]],
  },
  {
    key: "fleet_cards",
    where: "fleet cards",
    fields: [
      ["accountName", "customer"],
      ["driver", "driver"],
      ["plate", "vehicle"],
    ],
  },
  {
    key: "suppliers_data",
    where: "suppliers",
    fields: [["name", "supplier", "own"]],
  },
  {
    key: "purchase_orders",
    where: "orders",
    fields: [["supplierName", "supplier"]],
  },
  {
    key: "supplier_contracts",
    where: "supplier contracts",
    fields: [["supplier", "supplier"]],
  },
  {
    key: "expenses_data",
    where: "expenses",
    fields: [["vendor", "supplier"]],
  },
  {
    key: "tankers",
    where: "tankers",
    fields: [
      ["plate", "vehicle", "own"],
      ["driver", "driver"],
    ],
  },
  {
    key: "shift_employees",
    where: "team",
    fields: [["name", "staff", "own"]],
  },
  {
    key: "shift_data",
    where: "shifts",
    fields: [["employeeName", "staff"]],
  },
  {
    key: "leave_requests_data",
    where: "leave",
    fields: [["employeeName", "staff"]],
  },
];

/** The part of the books that the whole app holds open (FuelContext). */
export interface Books {
  clients?: Record<string, Row>;
  invoices?: Record<string, Row>;
  offloadingRecords?: Row[];
  deliveredTo?: string;
  deliveryData?: Row;
}
const LOADS: Place["fields"] = [
  ["supplier", "supplier"],
  ["driverName", "driver"],
  ["truckReg", "vehicle"],
];

const NO_VEHICLE =
  /^(payment|carried over debt|opening balance|pos\b.*|cash|-|n\/?a)$/i;
const isList = (v: unknown): v is Row[] => Array.isArray(v);

/** Every name in the books, and how often each way of writing it is used. */
export function seenNames(
  lists: Record<string, unknown>,
  books: Books,
  products: Array<{ name?: string; category?: string }> = [],
): SeenName[] {
  const by = new Map<string, SeenName>();
  const add = (kind: NameKind, raw: unknown, where: string, own = false) => {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name || name.length > 90) return;
    if (kind === "vehicle" && (NO_VEHICLE.test(name) || !/\d/.test(name)))
      return;
    const id = `${kind}|${name}`;
    const s = by.get(id) ?? { kind, name, places: {}, times: 0 };
    s.places[where] = (s.places[where] || 0) + 1;
    if (own) s.places.own = 1;
    s.times += 1;
    by.set(id, s);
  };
  for (const p of PLACES) {
    const rows = lists[p.key];
    if (isList(rows))
      for (const r of rows)
        for (const [f, kind, own] of p.fields)
          add(kind, r?.[f], p.where, own === "own");
  }
  for (const [key, c] of Object.entries(books.clients || {})) {
    if (!isList(c?.rows)) continue;
    add("customer", c.deliveredTo || key, "fuel statements");
    for (const r of c.rows) add("vehicle", r?.reg, "fuel statements");
  }
  for (const inv of Object.values(books.invoices || {}))
    add("customer", inv?.customer?.name || inv?.customerName, "invoices");
  for (const r of books.offloadingRecords || [])
    for (const [f, kind] of LOADS) add(kind, r?.[f], "fuel deliveries");
  for (const p of products) {
    add("product", p.name, "stock", true);
    add("category", p.category, "stock");
  }
  return [...by.values()];
}

export interface Change {
  store: string;
  id: string;
  field: string;
  old: unknown;
}
const idOf = (r: Row, i: number) => String(r?.id ?? `#${i}`);

/** The rows with the right name in place of the others. */
export function renamedRows(
  store: string,
  rows: Row[],
  fields: string[],
  from: string[],
  right: string,
): { rows: Row[]; changes: Change[] } {
  const wrong = new Set(from.filter((x) => x !== right));
  const changes: Change[] = [];
  const next = rows.map((r, i) => {
    let out = r;
    for (const f of fields) {
      const now = r?.[f];
      if (typeof now !== "string" || !wrong.has(now.trim())) continue;
      changes.push({ store, id: idOf(r, i), field: f, old: now });
      out = { ...out, [f]: right };
    }
    return out;
  });
  return { rows: changes.length ? next : rows, changes };
}

/** Puts back what `renamedRows` changed, unless somebody changed it since. */
export function restoredRows(
  rows: Row[],
  changes: Change[],
  right: string,
): Row[] {
  const by = new Map<string, Change[]>();
  for (const c of changes) by.set(c.id, [...(by.get(c.id) || []), c]);
  return rows.map((r, i) => {
    let out = r;
    for (const c of by.get(idOf(r, i)) || [])
      if (r[c.field] === right || c.field.endsWith("Id"))
        out = { ...out, [c.field]: c.old };
    return out;
  });
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Two credit accounts of one customer become one: what they owe and paid is
 * added up, and empty details are filled from the other. The entries have to
 * follow with `moved`.
 */
export function joinedAccounts(
  accounts: Row[],
  names: string[],
  right: string,
): { rows: Row[]; removed: Row[]; keep?: string } {
  const mine = accounts.filter((a) =>
    names.includes(String(a?.customerName || "").trim()),
  );
  if (mine.length < 2) return { rows: accounts, removed: [] };
  const first =
    mine.find((a) => String(a.customerName).trim() === right) || mine[0];
  const rest = mine.filter((a) => a !== first);
  const sum = (f: string) =>
    Math.round(mine.reduce((n, a) => n + num(a[f]), 0) * 100) / 100;
  const filled = { ...first };
  for (const a of rest)
    for (const [k, v] of Object.entries(a)) if (!filled[k] && v) filled[k] = v;
  const one = {
    ...filled,
    customerName: right,
    balanceUsed:
      Math.round(
        mine.reduce((n, a) => n + num(a.balanceUsed ?? a.balance), 0) * 100,
      ) / 100,
    totalPayments: sum("totalPayments"),
    totalPurchases: sum("totalPurchases"),
    creditLimit: Math.max(...mine.map((a) => num(a.creditLimit))),
  };
  return {
    rows: accounts.flatMap((a) =>
      a === first ? [one] : rest.includes(a) ? [] : [a],
    ),
    removed: [first, ...rest],
    keep: String(first.id),
  };
}

/** The same supplier twice: the first stays, with the other's details. */
export function joinedSuppliers(
  list: Row[],
  names: string[],
  right: string,
): { rows: Row[]; removed: Row[]; keep?: string } {
  const mine = list.filter((a) => names.includes(String(a?.name || "").trim()));
  if (mine.length < 2) return { rows: list, removed: [] };
  const first = mine.find((a) => String(a.name).trim() === right) || mine[0];
  const rest = mine.filter((a) => a !== first);
  const one: Row = { ...first, name: right };
  for (const a of rest)
    for (const [k, v] of Object.entries(a)) if (!one[k] && v) one[k] = v;
  return {
    rows: list.flatMap((a) =>
      a === first ? [one] : rest.includes(a) ? [] : [a],
    ),
    removed: [first, ...rest],
    keep: String(first.id),
  };
}

/** Points records of the removed ones to the one that stays. */
export function moved(
  store: string,
  rows: Row[],
  field: string,
  from: string[],
  to: string,
): { rows: Row[]; changes: Change[] } {
  const changes: Change[] = [];
  const next = rows.map((r, i) => {
    if (!from.includes(String(r?.[field])) || String(r[field]) === to) return r;
    changes.push({ store, id: idOf(r, i), field, old: r[field] });
    return { ...r, [field]: to };
  });
  return { rows: changes.length ? next : rows, changes };
}

const TOP = /^(carried over debt|opening balance)$/i;

/** The fuel statements of one customer as one sheet, in order of the days. */
export function joinedSheets(
  books: Books,
  names: string[],
  right: string,
): {
  clients: Record<string, Row>;
  key: string;
  removed: Record<string, Row>;
  /** Entries that stand in more than one of the sheets. */
  twice: number;
} | null {
  const clients = { ...(books.clients || {}) };
  // The open sheet is newer than its saved copy.
  if (
    books.deliveredTo &&
    names.includes(books.deliveredTo.trim()) &&
    isList(books.deliveryData?.rows) &&
    books.deliveryData.rows.length
  ) {
    const k =
      Object.keys(clients).find(
        (x) => (clients[x]?.deliveredTo || x) === books.deliveredTo,
      ) || books.deliveredTo;
    clients[k] = {
      ...clients[k],
      ...books.deliveryData,
      deliveredTo: books.deliveredTo,
    };
  }
  const keys = Object.keys(clients).filter(
    (k) =>
      isList(clients[k]?.rows) &&
      names.includes(String(clients[k].deliveredTo || k).trim()),
  );
  if (!keys.length) return null;
  const same = (k: string) => String(clients[k].deliveredTo || k).trim();
  if (keys.length === 1 && same(keys[0]) === right && keys[0] === right)
    return null;
  const removed = Object.fromEntries(keys.map((k) => [k, clients[k]]));
  const base = clients[keys.find((k) => same(k) === right) || keys[0]];
  const mark = (r: Row) =>
    [recordDay(r.date), r.reg, num(r.litres), num(r.amount)].join("|");
  const seen = new Set<string>();
  let twice = 0;
  const rows: Row[] = [];
  for (const k of keys) {
    const mine = clients[k].rows as Row[];
    for (const r of mine) if (seen.has(mark(r))) twice++;
    for (const r of mine) {
      seen.add(mark(r));
      rows.push(r);
    }
    delete clients[k];
  }
  if (keys.length > 1) {
    const place = new Map(rows.map((r, i) => [r, i]));
    rows.sort(
      (a, b) =>
        Number(TOP.test(String(b.reg))) - Number(TOP.test(String(a.reg))) ||
        recordDay(a.date).localeCompare(recordDay(b.date)) ||
        place.get(a)! - place.get(b)!,
    );
  }
  const columns: Row[] = [];
  for (const k of keys)
    for (const c of removed[k].columns || [])
      if (!columns.some((x) => x.key === c.key)) columns.push(c);
  const details = Object.assign(
    {},
    ...keys.map((k) => removed[k]),
    Object.fromEntries(Object.entries(base).filter(([, v]) => v)),
  );
  const done = recalculateLedger({
    columns: columns as never,
    rows: rows as never[],
    totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
  });
  clients[right] = {
    ...details,
    columns: done.columns,
    rows: done.rows,
    totals: done.totals,
    deliveredTo: right,
  };
  return { clients, key: right, removed, twice };
}

/** The sheets as they were, with what was written since in the joined one. */
export function splitSheets(
  clients: Record<string, Row>,
  key: string,
  removed: Record<string, Row>,
): Record<string, Row> {
  const now = clients[key];
  const next = { ...clients };
  delete next[key];
  Object.assign(next, removed);
  const old = new Set(
    Object.values(removed).flatMap((s) =>
      (s.rows as Row[]).map((r) => r._id).filter(Boolean),
    ),
  );
  const since = ((now?.rows || []) as Row[]).filter(
    (r) => r._id && !old.has(r._id),
  );
  if (!since.length) return next;
  const home = next[key] ? key : Object.keys(removed)[0];
  next[home] = { ...next[home], rows: [...next[home].rows, ...since] };
  return next;
}

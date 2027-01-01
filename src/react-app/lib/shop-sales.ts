/**
 * Shop (non-fuel) revenue.
 *
 * The till keeps only its latest 200 sales, so a report read from that list
 * loses older ones. Every shop sale is therefore also kept as a small line in
 * one record per month: `shop_sales_2026-12` = { [saleId]: { at, amount, vat } }.
 * Lines are keyed by sale, so saving twice or from two tills never double-counts.
 *
 * The enhanced till stores its sales in the `sales_enhanced` table instead.
 */
import { supabase } from "@/supabase/client";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { normalizeFuelType } from "@/react-app/config/pricing";
import { shiftForTime } from "@/react-app/lib/dates";
import { posSaleDate } from "@/react-app/lib/record-fields";

export interface ShopSale {
  id: string;
  /** Business day: sales after midnight belong to the night shift before. */
  date: string;
  amount: number;
  vat: number;
  /** What the goods cost, for the part whose cost price is known. */
  cost: number;
  /** Sales value of goods with no cost price. */
  uncosted: number;
}

interface ShopLine {
  at: string;
  amount: number;
  vat: number;
}
type ShopMonth = Record<string, ShopLine>;

const PREFIX = "shop_sales_";
const PAGE = 500;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const cents = (n: number) => Math.round(n * 100) / 100;

/** Shop part of one till sale, or null when it was fuel only. */
export function shopLineOf(txn: any): ShopLine | null {
  const items = (Array.isArray(txn?.items) ? txn.items : []).filter(
    (i: any) => !i?.fuelType,
  );
  const amount = cents(
    items.reduce((s: number, i: any) => s + num(i.total), 0),
  );
  const at = posSaleDate(txn);
  if (!(amount > 0) || !at || !txn?.id) return null;
  // Only standard-rated goods carry VAT, so share it by their value.
  const rated = (list: any[]) =>
    list
      .filter((i) => (i.vatCategory ?? "A") === "A")
      .reduce((s, i) => s + num(i.total), 0);
  const allRated = rated(txn.items);
  const vat =
    allRated > 0 ? cents((num(txn.totalVat) * rated(items)) / allRated) : 0;
  return { at: String(at), amount, vat };
}

/** A bare date has no time, and must not be read as midnight UTC. */
const timeOf = (at: string) =>
  new Date(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T12:00:00` : at);
const monthOf = (at: string) => shiftForTime(timeOf(at)).date.slice(0, 7);

/** Keep the shop part of these till sales for good. Safe to repeat. */
export async function archiveShopSales(
  txns: unknown,
  stationId?: string,
): Promise<void> {
  const months = new Map<string, ShopMonth>();
  for (const t of Array.isArray(txns) ? txns : []) {
    const line = shopLineOf(t);
    if (!line || Number.isNaN(timeOf(line.at).getTime())) continue;
    const month = monthOf(line.at);
    months.set(month, { ...months.get(month), [t.id]: line });
  }
  for (const [month, lines] of months) {
    const key = PREFIX + month;
    const saved =
      (await cloudStorageService.get<ShopMonth>(key, stationId)) || {};
    if (Object.keys(lines).every((id) => id in saved)) continue;
    await cloudStorageService.set(key, { ...saved, ...lines }, stationId);
  }
}

/** Take a deleted till sale out of the shop sales kept for good. */
export async function removeShopSale(
  txn: unknown,
  stationId?: string,
): Promise<void> {
  const line = shopLineOf(txn);
  if (!line || Number.isNaN(timeOf(line.at).getTime())) return;
  const key = PREFIX + monthOf(line.at);
  const saved = await cloudStorageService.get<ShopMonth>(key, stationId);
  const id = String((txn as { id: unknown }).id);
  if (!saved || !(id in saved)) return;
  const { [id]: _gone, ...rest } = saved;
  await cloudStorageService.set(key, rest, stationId);
}

/** Months from `from` to `to`, both YYYY-MM-DD, as YYYY-MM. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const last = to.slice(0, 7);
  while (out.length < 120) {
    const month = `${y}-${String(m).padStart(2, "0")}`;
    if (month > last) break;
    out.push(month);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Fuel sold as a product goes through a pump, so its meter already counts it. */
function isPumpedFuel(name: unknown): boolean {
  const fuel = normalizeFuelType(String(name ?? ""));
  return (
    !!fuel &&
    fuel !== "lpg" &&
    !/oil|lube|filter|additive|treatment|cleaner|can\b/i.test(String(name))
  );
}

/** One enhanced-till sale as a shop sale, or null when it was fuel only. */
export function shopSaleFromTable(
  row: any,
  costs: Map<string, number>,
): ShopSale | null {
  const at = new Date(row?.created_at);
  if (Number.isNaN(at.getTime())) return null;
  const items: any[] = Array.isArray(row.sale_items) ? row.sale_items : [];
  const fuel = items.filter((i) => isPumpedFuel(i.product_name));
  const goods = items.filter((i) => !isPumpedFuel(i.product_name));
  const sum = (list: any[], f: string) =>
    list.reduce((s, i) => s + num(i[f]), 0);
  const amount = cents(num(row.total_amount) - sum(fuel, "total_amount"));
  if (!(amount > 0)) return null;
  let cost = 0;
  let uncosted = goods.length === 0 ? amount : 0;
  for (const i of goods) {
    const unit = costs.get(i.product_id) || 0;
    if (unit > 0) cost += unit * num(i.quantity);
    else uncosted += num(i.total_amount);
  }
  return {
    id: row.id,
    date: shiftForTime(at).date,
    amount,
    vat: cents(Math.max(0, num(row.tax_amount) - sum(fuel, "tax_amount"))),
    cost: cents(cost),
    uncosted: cents(uncosted),
  };
}

async function loadTableSales(
  stationId: string,
  from: string,
  to: string,
): Promise<ShopSale[]> {
  // A day wider at each end; the business day is worked out per sale below.
  const edge = (day: string, hours: number) => {
    const d = new Date(`${day}T00:00:00`);
    d.setHours(d.getHours() + hours);
    return d.toISOString();
  };
  const rows: any[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await supabase
      .from("sales_enhanced")
      .select(
        "id, created_at, total_amount, tax_amount, status, sale_items(product_id, product_name, quantity, total_amount, tax_amount)",
      )
      .eq("station_id", stationId)
      .eq("status", "completed")
      .gte("created_at", edge(from, 0))
      .lt("created_at", edge(to, 48))
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data?.length ?? 0) < PAGE) break;
  }
  const costs = new Map<string, number>();
  if (rows.length > 0) {
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await supabase
        .from("products")
        .select("id, cost_price")
        .eq("station_id", stationId)
        .order("id", { ascending: true })
        .range(start, start + PAGE - 1);
      if (error) throw error;
      for (const p of data || []) costs.set(p.id, num(p.cost_price));
      if ((data?.length ?? 0) < PAGE) break;
    }
  }
  return rows.flatMap((r) => shopSaleFromTable(r, costs) ?? []);
}

export interface ShopSalesResult {
  sales: ShopSale[];
  /** True when part of the sales could not be read, so totals may be low. */
  incomplete: boolean;
}

/** All shop sales of a station between two business days, inclusive. */
export async function loadShopSales(
  stationId: string,
  from: string,
  to: string,
): Promise<ShopSalesResult> {
  const [months, recent, table] = await Promise.allSettled([
    Promise.all(
      monthsBetween(from, to).map((m) =>
        cloudStorageService.get<ShopMonth>(PREFIX + m, stationId),
      ),
    ),
    cloudStorageService.get<any[]>("pos_transactions", stationId),
    loadTableSales(stationId, from, to),
  ]);
  const lines: ShopMonth = {};
  // Till sales not archived yet, for example those from before this existed.
  if (recent.status === "fulfilled")
    for (const t of Array.isArray(recent.value) ? recent.value : []) {
      const line = shopLineOf(t);
      if (line) lines[t.id] = line;
    }
  if (months.status === "fulfilled")
    for (const m of months.value) Object.assign(lines, m || {});

  const sales: ShopSale[] = [];
  for (const [id, l] of Object.entries(lines)) {
    const at = timeOf(l.at);
    if (Number.isNaN(at.getTime())) continue;
    sales.push({
      id,
      date: shiftForTime(at).date,
      amount: num(l.amount),
      vat: num(l.vat),
      cost: 0,
      uncosted: num(l.amount),
    });
  }
  if (table.status === "fulfilled") sales.push(...table.value);
  return {
    sales: sales.filter((s) => s.date >= from && s.date <= to),
    incomplete: [months, recent, table].some((r) => r.status === "rejected"),
  };
}

export function sumShopSales(sales: ShopSale[]) {
  return sales.reduce(
    (t, s) => ({
      amount: t.amount + s.amount,
      vat: t.vat + s.vat,
      cost: t.cost + s.cost,
      uncosted: t.uncosted + s.uncosted,
      count: t.count + 1,
    }),
    { amount: 0, vat: 0, cost: 0, uncosted: 0, count: 0 },
  );
}

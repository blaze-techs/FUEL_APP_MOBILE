/** The stock movements of Stock Management: each changes the real stock. */
import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, Search, X } from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { emit } from "@/react-app/lib/automation-engine";
import {
  getCurrencySymbol,
  getLocaleForCountry,
} from "@/react-app/lib/currency";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import {
  cancelStockTransfer,
  completeStockTransfer,
  fetchInventoryTransactions,
  receiveStock,
} from "@/react-app/lib/pos-service";
import { foldRepeats } from "@/react-app/lib/stock-repeats";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { supabase } from "@/supabase/client";

export const qty = (n: unknown) =>
  (Number(n) || 0).toLocaleString(getLocaleForCountry(), {
    maximumFractionDigits: 2,
  });
export const money = (n: number, currency?: string) =>
  `${getCurrencySymbol(currency)} ${(Number(n) || 0).toLocaleString(
    getLocaleForCountry(),
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  )}`;
/** Empty stays empty: it is not a count of zero. */
const read = (v: string): number | null =>
  v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v);

/** 0 is a real level: "do not remind me". */
export const reorderLevel = (p: any) => Number(p?.reorder_level ?? 10);
export const isLow = (p: any) =>
  p?.is_active !== false &&
  reorderLevel(p) > 0 &&
  (Number(p?.stock_quantity) || 0) <= reorderLevel(p);

const CARD =
  "rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-white/10 dark:bg-white/5";
const FIELD =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-gray-900 dark:border-white/10 dark:bg-gray-900 dark:text-white";
const LABEL = "mb-1 block text-xs text-gray-600 dark:text-gray-300";
const SMALL = "text-xs text-gray-600 dark:text-gray-300";

const matches = (p: any, search: string) => {
  const s = search.trim().toLowerCase();
  return (
    !s ||
    [p.name, p.sku, p.barcode].some((x) =>
      String(x ?? "")
        .toLowerCase()
        .includes(s),
    )
  );
};

/** Search a product by name, SKU or barcode. Enter takes the only match. */
function ProductPicker({
  products,
  onPick,
  label,
}: {
  products: any[];
  onPick: (p: any) => void;
  label: string;
}) {
  const [search, setSearch] = useState("");
  const found = search ? products.filter((p) => matches(p, search)) : [];
  const pick = (p: any) => {
    onPick(p);
    setSearch("");
  };
  return (
    <div className="relative">
      <Search
        className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
        size={16}
      />
      <input
        type="text"
        aria-label={label}
        placeholder="Search by name, SKU or barcode"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const exact = found.find(
            (p) => p.barcode === search.trim() || p.sku === search.trim(),
          );
          if (exact || found.length === 1) pick(exact ?? found[0]);
        }}
        className={`${FIELD} !pl-10`}
      />
      {search && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-xl dark:border-white/10 dark:bg-gray-900">
          {found.length === 0 && (
            <p className={`p-3 ${SMALL}`}>No product matches.</p>
          )}
          {found.slice(0, 10).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => pick(p)}
              className="block w-full border-b border-gray-100 px-3 py-2 text-left text-sm last:border-0 dark:border-white/5"
            >
              {p.name}
              <span className={`block ${SMALL}`}>
                {p.sku}, in stock: {qty(p.stock_quantity)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const Submit = ({
  busy,
  disabled,
  onClick,
  children,
}: {
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    className="btn btn-primary w-full justify-center py-3"
    disabled={busy || disabled}
    onClick={onClick}
  >
    {busy && <Loader2 size={16} className="animate-spin" />} {children}
  </button>
);

const Remove = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button
    type="button"
    aria-label={`Remove ${name}`}
    className="p-2 text-red-600 dark:text-red-400"
    onClick={onClick}
  >
    <X size={18} />
  </button>
);

/* ------------------------------------------------------------------ */

const REASONS = [
  "Goods received",
  "Damaged",
  "Expired",
  "Lost or stolen",
  "Used at the station",
  "Entry mistake",
];

export function AdjustmentForm({
  products,
  onSubmit,
  isLoading,
}: {
  products: any[];
  onSubmit: (
    data: { productId: string; newQuantity: number; reason: string }[],
  ) => Promise<boolean>;
  isLoading: boolean;
}) {
  const [rows, setRows] = useState<
    { id: string; value: string; reason: string }[]
  >([]);
  const set = (id: string, change: object) =>
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const ready =
    rows.length > 0 &&
    rows.every((r) => (read(r.value) ?? -1) >= 0 && r.reason.trim());
  return (
    <div className="space-y-4">
      <div className={CARD}>
        <h4 className="mb-3 font-medium">Correct the stock of a product</h4>
        <ProductPicker
          products={products}
          label="Product to adjust"
          onPick={(p) =>
            setRows((all) =>
              all.some((r) => r.id === p.id)
                ? all
                : [
                    ...all,
                    {
                      id: p.id,
                      value: String(Number(p.stock_quantity) || 0),
                      reason: "",
                    },
                  ],
            )
          }
        />
      </div>
      <datalist id="adjust-reasons">
        {REASONS.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {rows.map((r) => {
        const p = products.find((x) => x.id === r.id);
        const now = Number(p?.stock_quantity) || 0;
        const next = read(r.value);
        const diff = next === null ? 0 : next - now;
        return (
          <div key={r.id} className={CARD}>
            <div className="flex items-start justify-between">
              <div>
                <p className="font-medium">{p?.name}</p>
                <p className={SMALL}>
                  In stock: {qty(now)}
                  {diff !== 0 &&
                    `, change ${diff > 0 ? "+" : ""}${qty(diff)} (${money(Math.abs(diff) * (Number(p?.cost_price) || 0))} at cost)`}
                </p>
              </div>
              <Remove
                name={p?.name}
                onClick={() => setRows((all) => all.filter((x) => x !== r))}
              />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <label>
                <span className={LABEL}>New quantity</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={r.value}
                  onChange={(e) => set(r.id, { value: e.target.value })}
                  className={FIELD}
                />
              </label>
              <label>
                <span className={LABEL}>Reason *</span>
                <input
                  list="adjust-reasons"
                  value={r.reason}
                  onChange={(e) => set(r.id, { reason: e.target.value })}
                  className={FIELD}
                />
              </label>
            </div>
          </div>
        );
      })}
      {rows.length > 0 && (
        <Submit
          busy={isLoading}
          disabled={!ready}
          onClick={async () => {
            if (
              await onSubmit(
                rows.map((r) => ({
                  productId: r.id,
                  newQuantity: read(r.value)!,
                  reason: r.reason.trim(),
                })),
              )
            )
              setRows([]);
          }}
        >
          Apply {rows.length} adjustment{rows.length === 1 ? "" : "s"}
        </Submit>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function TransferForm({
  products,
  stations,
  onSubmit,
  isLoading,
  onTransferChanged,
}: {
  products: any[];
  stations: any[];
  onSubmit: (data: {
    productId: string;
    toStationId: string;
    quantity: number;
    notes: string;
  }) => Promise<boolean>;
  isLoading: boolean;
  onTransferChanged?: () => void;
}) {
  const { currentStation } = useStations();
  const others = stations.filter((s) => s.id !== currentStation?.id);
  const blank = { productId: "", toStationId: "", quantity: "1", notes: "" };
  const [form, setForm] = useState(blank);
  const [made, setMade] = useState(0);
  const p = products.find((x) => x.id === form.productId);
  const amount = read(form.quantity) ?? 0;
  const tooMuch = !!p && amount > (Number(p.stock_quantity) || 0);
  return (
    <div className="space-y-4">
      {others.length === 0 ? (
        <p className={`${CARD} text-sm`}>
          A transfer moves stock to another of your stations. You have one
          station, so there is nowhere to send it yet.
        </p>
      ) : (
        <div className={`${CARD} space-y-3`}>
          <h4 className="font-medium">Send stock to another station</h4>
          <ProductPicker
            products={products}
            label="Product to send"
            onPick={(x) => setForm({ ...form, productId: x.id })}
          />
          {p && (
            <p className="text-sm">
              {p.name}, in stock: {qty(p.stock_quantity)}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className={LABEL}>To station</span>
              <select
                value={form.toStationId}
                onChange={(e) =>
                  setForm({ ...form, toStationId: e.target.value })
                }
                className={FIELD}
              >
                <option value="">Choose</option>
                {others.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={LABEL}>Quantity</span>
              <input
                type="number"
                min="0"
                step="any"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                className={FIELD}
              />
            </label>
          </div>
          <label className="block">
            <span className={LABEL}>Notes</span>
            <input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className={FIELD}
            />
          </label>
          {tooMuch && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              Only {qty(p.stock_quantity)} in stock.
            </p>
          )}
          <Submit
            busy={isLoading}
            disabled={!p || !form.toStationId || !(amount > 0) || tooMuch}
            onClick={async () => {
              if (await onSubmit({ ...form, quantity: amount })) {
                setForm({ ...blank, toStationId: form.toStationId });
                setMade((n) => n + 1);
              }
            }}
          >
            Create transfer
          </Submit>
        </div>
      )}
      <TransfersList
        key={made}
        products={products}
        stations={stations}
        onComplete={onTransferChanged}
      />
    </div>
  );
}

function TransfersList({
  products,
  stations,
  onComplete,
}: {
  products: any[];
  stations: any[];
  onComplete?: () => void;
}) {
  const { currentStation } = useStations();
  const here = currentStation?.id;
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!here) return;
    let live = true;
    void (async () => {
      const ask = (column: string) =>
        supabase
          .from("stock_transfers")
          .select("*, products(name)")
          .eq(column, here)
          .order("created_at", { ascending: false })
          .limit(30);
      const [out, into] = await Promise.all([
        ask("from_station_id"),
        ask("to_station_id"),
      ]);
      if (live)
        setRows(
          [...(out.data || []), ...(into.data || [])].sort((a, b) =>
            a.created_at < b.created_at ? 1 : -1,
          ),
        );
    })();
    return () => {
      live = false;
    };
  }, [here, again]);

  const act = async (
    id: string,
    run: (id: string) => Promise<{ success: boolean; error?: string }>,
    done: string,
  ) => {
    setBusy(id);
    const r = await run(id);
    setBusy("");
    if (!r.success) {
      toastError(r.error || "That did not work.");
      return;
    }
    toastSuccess(done);
    setAgain((n) => n + 1);
    onComplete?.();
  };
  const name = (id: string) =>
    stations.find((s) => s.id === id)?.name ??
    (id === here ? currentStation?.name : "another station");

  if (!rows.length) return <p className={`py-4 ${SMALL}`}>No transfers yet.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((t) => (
        <li key={t.id} className={`${CARD} text-sm`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium">
                {qty(t.quantity)} x{" "}
                {t.products?.name ??
                  products.find((p) => p.id === t.product_id)?.name ??
                  "product"}
              </p>
              <p className={SMALL}>
                {t.from_station_id === here
                  ? `To ${name(t.to_station_id)}`
                  : `From ${name(t.from_station_id)}`}
                , {new Date(t.created_at).toLocaleDateString()},{" "}
                {t.transfer_number}
              </p>
            </div>
            {t.status === "pending" ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!!busy}
                  onClick={() =>
                    void act(
                      t.id,
                      completeStockTransfer,
                      "Stock moved to the other station.",
                    )
                  }
                >
                  Received
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() =>
                    void act(t.id, cancelStockTransfer, "Transfer called off.")
                  }
                >
                  Cancel
                </button>
              </div>
            ) : (
              <span className={`${SMALL} capitalize`}>{t.status}</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */

export function CountForm({
  products,
  onSubmit,
  isLoading,
}: {
  products: any[];
  onSubmit: (
    data: { productId: string; countedQuantity: number; variance: number }[],
  ) => Promise<boolean>;
  isLoading: boolean;
}) {
  const [rows, setRows] = useState<{ id: string; value: string }[]>([]);
  const active = products.filter((p) => p.is_active !== false);
  const addAll = () =>
    setRows((all) => [
      ...all,
      ...active
        .filter((p) => !all.some((r) => r.id === p.id))
        .map((p) => ({ id: p.id, value: "" })),
    ]);
  const counted = rows.flatMap((r) => {
    const p = products.find((x) => x.id === r.id);
    const n = read(r.value);
    if (!p || n === null || n < 0) return [];
    const variance =
      Math.round((n - (Number(p.stock_quantity) || 0)) * 100) / 100;
    return [
      {
        productId: r.id,
        countedQuantity: n,
        variance,
        value: variance * (Number(p.cost_price) || 0),
      },
    ];
  });
  const off = counted.filter((c) => c.variance !== 0);
  return (
    <div className="space-y-4">
      <div className={`${CARD} space-y-3`}>
        <h4 className="font-medium">Count what is on the shelf</h4>
        <ProductPicker
          products={active}
          label="Product to count"
          onPick={(p) =>
            setRows((all) =>
              all.some((r) => r.id === p.id)
                ? all
                : [...all, { id: p.id, value: "" }],
            )
          }
        />
        <button
          type="button"
          className="btn btn-outline"
          disabled={rows.length >= active.length}
          onClick={addAll}
        >
          Count all {active.length} products
        </button>
      </div>
      {rows.length > 0 && (
        <>
          <ul className="space-y-2">
            {rows.map((r) => {
              const p = products.find((x) => x.id === r.id);
              const c = counted.find((x) => x.productId === r.id);
              return (
                <li key={r.id} className={`${CARD} flex items-center gap-3`}>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{p?.name}</p>
                    <p className={SMALL}>
                      Should be {qty(p?.stock_quantity)}
                      {c &&
                        (c.variance === 0
                          ? ", correct"
                          : `, ${c.variance > 0 ? "+" : ""}${qty(c.variance)}`)}
                    </p>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    aria-label={`Counted ${p?.name}`}
                    placeholder="Counted"
                    value={r.value}
                    onChange={(e) =>
                      setRows((all) =>
                        all.map((x) =>
                          x.id === r.id ? { ...x, value: e.target.value } : x,
                        ),
                      )
                    }
                    className={`${FIELD} !w-28`}
                  />
                  <Remove
                    name={p?.name}
                    onClick={() => setRows((all) => all.filter((x) => x !== r))}
                  />
                </li>
              );
            })}
          </ul>
          <p role="status" className="text-sm">
            {counted.length} of {rows.length} counted, {off.length} differ,{" "}
            {money(off.reduce((s, c) => s + c.value, 0))} at cost. Products
            without a count are left as they are.
          </p>
          <Submit
            busy={isLoading}
            disabled={!counted.length}
            onClick={async () => {
              if (await onSubmit(counted.map(({ value: _value, ...c }) => c)))
                setRows((all) => all.filter((r) => read(r.value) === null));
            }}
          >
            Save count
          </Submit>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function WastageForm({
  products,
  onSubmit,
  isLoading,
}: {
  products: any[];
  onSubmit: (data: {
    productId: string;
    quantity: number;
    notes: string;
  }) => Promise<boolean>;
  isLoading: boolean;
}) {
  const blank = { productId: "", quantity: "1", notes: "" };
  const [form, setForm] = useState(blank);
  const [done, setDone] = useState(0);
  const p = products.find((x) => x.id === form.productId);
  const amount = read(form.quantity) ?? 0;
  const tooMuch = !!p && amount > (Number(p.stock_quantity) || 0);
  return (
    <div className="space-y-4">
      <div className={`${CARD} space-y-3`}>
        <h4 className="font-medium">
          Record damaged, expired or spilled stock
        </h4>
        <ProductPicker
          products={products}
          label="Product that was lost"
          onPick={(x) => setForm({ ...form, productId: x.id })}
        />
        {p && (
          <p className="text-sm">
            {p.name}, in stock: {qty(p.stock_quantity)}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={LABEL}>Quantity</span>
            <input
              type="number"
              min="0"
              step="any"
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              className={FIELD}
            />
          </label>
          <label>
            <span className={LABEL}>Reason *</span>
            <input
              list="waste-reasons"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className={FIELD}
            />
          </label>
        </div>
        <datalist id="waste-reasons">
          {["Expired", "Damaged", "Leaked", "Spilled", "Broken"].map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
        {tooMuch && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            Only {qty(p.stock_quantity)} in stock.
          </p>
        )}
        {p && amount > 0 && !tooMuch && (
          <p className="text-sm">
            Loss at cost: {money(amount * (Number(p.cost_price) || 0))}
          </p>
        )}
        <Submit
          busy={isLoading}
          disabled={!p || !(amount > 0) || tooMuch || !form.notes.trim()}
          onClick={async () => {
            if (await onSubmit({ ...form, quantity: amount })) {
              setForm(blank);
              setDone((n) => n + 1);
            }
          }}
        >
          Record wastage
        </Submit>
      </div>
      <HistoryTable key={done} only="wastage" />
    </div>
  );
}

/* ------------------------------------------------------------------ */

const TYPE: Record<string, string> = {
  sale: "Sale",
  adjustment: "Adjustment",
  adjustment_in: "Added",
  adjustment_out: "Removed",
  transfer_in: "Transfer in",
  transfer_out: "Transfer out",
  restock: "Received",
  count: "Count",
  wastage: "Wastage",
};
const PAGE = 100;

export function HistoryTable({ only }: { only?: string }) {
  const { currentStation } = useStations();
  const id = currentStation?.id;
  const [rows, setRows] = useState<any[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [search, setSearch] = useState("");
  const [type, setType] = useState(only ?? "");
  const [since, setSince] = useState("");
  useEffect(() => {
    if (!id) return;
    let live = true;
    void fetchInventoryTransactions(id, undefined, limit).then(
      (d) => live && setRows(d),
    );
    return () => {
      live = false;
    };
  }, [id, limit]);
  const shown = useMemo(
    () =>
      foldRepeats(rows ?? []).filter(
        (t) =>
          (!type || t.transaction_type === type) &&
          (!since || localDateISO(new Date(t.created_at)) >= since) &&
          (!search ||
            matches(t.products ?? {}, search) ||
            String(t.notes || "")
              .toLowerCase()
              .includes(search.toLowerCase())),
      ),
    [rows, type, since, search],
  );
  const types = [...new Set((rows ?? []).map((t) => t.transaction_type))];

  if (!rows)
    return (
      <p role="status" className={`py-6 ${SMALL}`}>
        Loading
      </p>
    );
  const value = shown.reduce(
    (s, t) =>
      s + Math.abs(Number(t.quantity_change) || 0) * (Number(t.unit_cost) || 0),
    0,
  );
  return (
    <div className="space-y-3">
      {only ? (
        <h4 className="font-medium">
          Recorded before ({shown.length}, {money(value)} at cost)
        </h4>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-40 flex-1">
            <span className={LABEL}>Product or note</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={FIELD}
            />
          </label>
          <label>
            <span className={LABEL}>Type</span>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className={FIELD}
            >
              <option value="">All</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {TYPE[t] ?? t}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={LABEL}>From</span>
            <input
              type="date"
              value={since}
              onChange={(e) => setSince(e.target.value)}
              className={FIELD}
            />
          </label>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!shown.length}
            onClick={() =>
              downloadCsv(`stock-history-${todayLocalISO()}.csv`, [
                [
                  "Date",
                  "Product",
                  "SKU",
                  "Type",
                  "Change",
                  "Before",
                  "After",
                  "Notes",
                ],
                ...shown.map((t) => [
                  new Date(t.created_at).toLocaleString(),
                  t.products?.name ?? "",
                  t.products?.sku ?? "",
                  TYPE[t.transaction_type] ?? t.transaction_type,
                  t.quantity_change,
                  t.previous_quantity ?? "",
                  t.new_quantity ?? "",
                  t.notes ?? "",
                ]),
              ])
            }
          >
            <Download size={16} /> Export
          </button>
        </div>
      )}
      {shown.length === 0 ? (
        <p className={`py-4 ${SMALL}`}>Nothing recorded yet.</p>
      ) : (
        <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-white/10 dark:border-white/10">
          {shown.map((t) => (
            <li key={t.id} className="flex gap-3 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">
                  {t.products?.name || "Deleted product"}
                </p>
                <p className={SMALL}>
                  {TYPE[t.transaction_type] ?? t.transaction_type},{" "}
                  {new Date(t.created_at).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                  {t.notes ? `. ${t.notes}` : ""}
                  {t.repeats > 1 &&
                    `. Saved ${t.repeats} times by an earlier fault, counted once.`}
                </p>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <p
                  className={`font-semibold ${Number(t.quantity_change) < 0 ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}
                >
                  {Number(t.quantity_change) > 0 ? "+" : ""}
                  {qty(t.quantity_change)}
                </p>
                <p className={SMALL}>
                  {qty(t.previous_quantity)} to {qty(t.new_quantity)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {rows.length >= limit && (
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setLimit((n) => n + PAGE)}
        >
          Show older
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

/** What to order, worked out from the stock as it is now. */
export function ReordersPanel({
  products,
  onFulfilled,
}: {
  products: any[];
  onFulfilled: () => void;
}) {
  const { currentStation } = useStations();
  const [got, setGot] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const low = products
    .filter(isLow)
    .map((p) => {
      const stock = Number(p.stock_quantity) || 0;
      return {
        p,
        stock,
        order: Math.max(1, Math.ceil(reorderLevel(p) * 2 - stock)),
      };
    })
    .sort((a, b) => a.stock / reorderLevel(a.p) - b.stock / reorderLevel(b.p));
  const total = low.reduce(
    (s, x) => s + x.order * (Number(x.p.cost_price) || 0),
    0,
  );

  const receive = async (p: any, amount: number) => {
    if (!currentStation?.id) return;
    setBusy(p.id);
    const r = await receiveStock(
      currentStation.id,
      p.id,
      amount,
      "Received for a reorder",
    );
    setBusy("");
    if (!r.success) {
      toastError(r.error || "The stock could not be added.");
      return;
    }
    emit({
      type: "stock:adjusted",
      productId: p.id,
      stationId: currentStation.id,
      newQty: r.newQuantity ?? null,
      reason: "Received for a reorder",
    });
    setGot((g) => ({ ...g, [p.id]: "" }));
    toastSuccess(`${qty(amount)} ${p.name} added to stock.`);
    onFulfilled();
  };

  if (!low.length)
    return (
      <p className={`${CARD} text-sm`}>
        Nothing to order. A product is listed here when its stock is at or below
        its reorder level. Set the level to 0 to leave a product out.
      </p>
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          {low.length} product{low.length === 1 ? "" : "s"} to order, about{" "}
          {money(total)} at cost.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("suppliers")}
          >
            Open suppliers
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() =>
              downloadCsv(`order-list-${todayLocalISO()}.csv`, [
                ["Product", "SKU", "In stock", "Reorder level", "Order"],
                ...low.map((x) => [
                  x.p.name,
                  x.p.sku,
                  x.stock,
                  reorderLevel(x.p),
                  x.order,
                ]),
              ])
            }
          >
            <Download size={16} /> Order list
          </button>
        </div>
      </div>
      <ul className="space-y-2">
        {low.map(({ p, stock, order }) => {
          const amount = read(got[p.id] || String(order)) ?? 0;
          return (
            <li
              key={p.id}
              className={`${CARD} flex flex-wrap items-center gap-3`}
            >
              <div className="min-w-40 flex-1">
                <p className="font-medium">{p.name}</p>
                <p className={SMALL}>
                  In stock {qty(stock)}, reorder level {qty(reorderLevel(p))},
                  order {qty(order)}
                </p>
              </div>
              <input
                type="number"
                min="0"
                step="any"
                aria-label={`Received ${p.name}`}
                value={got[p.id] ?? ""}
                placeholder={String(order)}
                onChange={(e) =>
                  setGot((g) => ({ ...g, [p.id]: e.target.value }))
                }
                className={`${FIELD} !w-24`}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!busy || !(amount > 0)}
                onClick={() => void receive(p, amount)}
              >
                Received
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

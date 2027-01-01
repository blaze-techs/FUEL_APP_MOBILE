/* The parts that invoices, quotations and receipts have in common. */
import { Plus, Trash2 } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { resolveContractPrice } from "@/react-app/lib/contract-pricing";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { useLoyalty } from "@/react-app/lib/useLoyalty";
import { formatNumber } from "@/react-app/utils/formatUtils";

export interface Customer {
  name: string;
  address: string;
  phone: string;
}

/** Everyone the station knows: accounts, statements, members, invoices. */
export function useKnownCustomers(): Customer[] {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const { customers } = useCustomerDebts();
  const { customers: members } = useLoyalty(currentStation?.id);
  return useMemo(() => {
    const list: Customer[] = [];
    const add = (name: unknown, phone?: unknown, address?: unknown) => {
      const n = String(name || "").trim();
      if (!n) return;
      let c = list.find((x) => sameCustomer(x.name, n));
      if (!c) list.push((c = { name: n, phone: "", address: "" }));
      c.phone ||= String(phone || "");
      c.address ||= String(address || "");
    };
    for (const c of Object.values(state.clients || {}) as any[])
      add(c?.name || c?.deliveredTo, c?.phone, c?.address);
    customers.forEach((c) => add(c.name, c.phone));
    for (const i of Object.values(state.invoices || {}) as any[])
      add(i?.customer?.name, i?.customer?.phone, i?.customer?.address);
    members.forEach((m) => add(m.name, m.phone));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [state.clients, state.invoices, customers, members]);
}

export function CustomerFields({
  value,
  onChange,
  label = "Customer",
}: {
  value: Customer;
  onChange: (c: Customer) => void;
  label?: string;
}) {
  const known = useKnownCustomers();
  const id = `known-${label.replace(/\W+/g, "-")}`;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={label} className="sm:col-span-2">
        <input
          className={inputClass}
          list={id}
          placeholder="Choose or type a name"
          value={value.name}
          onChange={(e) => {
            const c = known.find((k) => k.name === e.target.value);
            onChange(
              c
                ? {
                    name: c.name,
                    phone: c.phone || value.phone,
                    address: c.address || value.address,
                  }
                : { ...value, name: e.target.value },
            );
          }}
        />
        <datalist id={id}>
          {known.map((k) => (
            <option key={k.name} value={k.name}>
              {k.phone}
            </option>
          ))}
        </datalist>
      </Field>
      <Field label="Address">
        <input
          className={inputClass}
          value={value.address}
          onChange={(e) => onChange({ ...value, address: e.target.value })}
        />
      </Field>
      <Field label="Phone">
        <input
          className={inputClass}
          inputMode="tel"
          value={value.phone}
          onChange={(e) => onChange({ ...value, phone: e.target.value })}
        />
      </Field>
    </div>
  );
}

export interface Line {
  desc: string;
  /** Left empty while it is being typed. */
  qty?: number;
  price?: number;
  total: number;
}
export const blankLine = (): Line => ({ desc: "", qty: 1, price: 0, total: 0 });
export const filledLines = (items: Line[]) =>
  items.filter((i) => i.desc?.trim() || Number(i.price) > 0);
const total = (l: Line) =>
  Math.round((Number(l.qty) || 0) * (Number(l.price) || 0) * 100) / 100;

export function LineItems({
  items,
  onChange,
  currency,
  customer,
  qtyLabel = "Qty",
  children,
}: {
  items: Line[];
  onChange: (items: Line[]) => void;
  currency: string;
  customer: string;
  qtyLabel?: string;
  children?: ReactNode;
}) {
  const { currentStation } = useStations();
  const fuels = useStationFuelTypes(currentStation?.id);
  const { data: rules } = useCloudKV<any[]>(
    "customer_price_lists",
    currentStation?.id,
    [],
  );
  const symbol = getCurrencySymbol(currency);
  const set = (i: number, d: Partial<Line>) =>
    onChange(
      items.map((l, j) => {
        if (j !== i) return l;
        const next = { ...l, ...d };
        return { ...next, total: total(next) };
      }),
    );
  /** The customer's agreed price, or else the pump price. */
  const priceOf = (fuel: string) =>
    resolveContractPrice(
      customer,
      fuel,
      fuels.getPriceFor(fuel),
      Array.isArray(rules) ? rules : [],
    );
  const num = (v: string) =>
    v === "" ? undefined : Math.max(0, Number(v) || 0);

  return (
    <div className="space-y-3">
      {items.map((l, i) => {
        const price = l.desc ? priceOf(l.desc) : null;
        return (
          <div
            key={i}
            className="grid grid-cols-2 items-start gap-2 border-b border-gray-200 pb-3 dark:border-gray-700 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_8rem_2.5rem]"
          >
            <Field label="Description" className="col-span-2 sm:col-span-1">
              <input
                className={inputClass}
                value={l.desc}
                onChange={(e) => set(i, { desc: e.target.value })}
              />
            </Field>
            <Field label={qtyLabel || "Qty"}>
              <input
                type="number"
                min="0"
                step="any"
                className={inputClass}
                value={l.qty ?? ""}
                onChange={(e) => set(i, { qty: num(e.target.value) })}
              />
            </Field>
            <Field label={`Price (${symbol})`}>
              <input
                type="number"
                min="0"
                step="any"
                className={inputClass}
                value={l.price ?? ""}
                onChange={(e) => set(i, { price: num(e.target.value) })}
              />
              {price != null && price !== l.price && (
                <button
                  type="button"
                  className="mt-1 text-xs underline"
                  onClick={() => set(i, { price })}
                >
                  Use {formatNumber(price, 2)}
                </button>
              )}
            </Field>
            <div className="text-sm">
              <span className="mb-1 block font-medium text-gray-700 dark:text-gray-200">
                Amount
              </span>
              <span className="block py-2 font-semibold tabular-nums">
                {formatNumber(total(l), 2)}
              </span>
            </div>
            <button
              type="button"
              className="justify-self-end p-2 text-red-600 sm:mt-6"
              aria-label={`Remove line ${i + 1}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              <Trash2 size={18} />
            </button>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => onChange([...items, blankLine()])}
        >
          <Plus size={16} /> Add Item
        </button>
        {fuels.activeFuelTypes.map((f) => {
          const price = priceOf(f.name);
          return (
            <button
              key={f.name}
              type="button"
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600"
              onClick={() => {
                const line = {
                  desc: fuels.labelOf(f.name) || f.name,
                  qty: undefined,
                  price: price ?? 0,
                  total: 0,
                };
                // An empty line is filled before a new one is made.
                const empty = items.findIndex((l) => !l.desc.trim());
                onChange(
                  empty < 0
                    ? [...items, line]
                    : items.map((l, j) => (j === empty ? line : l)),
                );
              }}
            >
              + {fuels.labelOf(f.name) || f.name}
            </button>
          );
        })}
        {children}
      </div>
    </div>
  );
}

export function Sums({
  subtotal,
  tax,
  taxRate,
  total: sum,
  currency,
}: {
  subtotal: number;
  tax: number;
  taxRate: number;
  total: number;
  currency: string;
}) {
  const symbol = getCurrencySymbol(currency);
  return (
    <dl className="ml-auto grid max-w-xs grid-cols-2 gap-1 text-right text-sm tabular-nums">
      {tax > 0 && (
        <>
          <dt>Subtotal</dt>
          <dd>{formatNumber(subtotal, 2)}</dd>
          <dt>Tax {taxRate}%</dt>
          <dd>{formatNumber(tax, 2)}</dd>
        </>
      )}
      <dt className="text-lg font-bold">Total</dt>
      <dd className="text-lg font-bold">
        {symbol} {formatNumber(sum, 2)}
      </dd>
    </dl>
  );
}

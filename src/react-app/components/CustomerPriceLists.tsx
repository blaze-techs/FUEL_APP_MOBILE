/* Agreed prices per customer. The till, invoices and credit purchases use them
 * when the customer and the fuel match, so both are picked from your lists. */
import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import type { ContractPriceRule } from "@/react-app/lib/contract-pricing";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function CustomerPriceLists() {
  const { currentStation } = useStations();
  const currency = getCurrencySymbol();
  const fuels = useStationFuelTypes(currentStation?.id);
  const { customers } = useCustomerDebts();
  const { data, setData: setRules } = useCloudKV<ContractPriceRule[]>(
    "customer_price_lists",
    currentStation?.id,
    [],
  );
  const rules = useMemo(
    () =>
      [...(data || [])].sort((a, b) => a.customer.localeCompare(b.customer)),
    [data],
  );
  const [customer, setCustomer] = useState("");
  const [fuel, setFuel] = useState("");
  const [price, setPrice] = useState("");

  const labels = fuels.activeFuelTypes.map(
    (f) => fuels.labelOf(f.name) || f.name,
  );
  const normal = (label: string) => {
    const f = fuels.activeFuelTypes.find(
      (x) => (fuels.labelOf(x.name) || x.name) === label,
    );
    return f ? fuels.getPriceFor(f.name) : undefined;
  };
  const gap = (rule: ContractPriceRule) => {
    const pump = normal(rule.fuelType);
    return pump ? rule.price - pump : null;
  };

  const save = () => {
    const p = Number(price);
    if (!customer.trim()) return toastError("Enter the customer.");
    if (!fuel) return toastError("Choose the fuel.");
    if (!(p > 0)) return toastError("Enter the price a litre.");
    const same = (r: ContractPriceRule) =>
      sameCustomer(r.customer, customer) &&
      r.fuelType.toLowerCase() === fuel.toLowerCase();
    setRules((list) => {
      const old = (list || []).find(same);
      const rule = {
        id:
          old?.id ||
          `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        customer: customer.trim(),
        fuelType: fuel,
        price: p,
      };
      return [rule, ...(list || []).filter((r) => !same(r))];
    });
    toastSuccess(`${customer.trim()} pays ${currency} ${p} for ${fuel}.`);
    setPrice("");
  };

  return (
    <section className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <Tag size={18} /> Customer price lists
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          The price a customer agreed to. Point of Sale, Invoice and credit
          purchases use it by themselves.
        </p>
      </div>
      <form
        className="card grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Customer">
          <input
            className={inputClass}
            list="price-list-customers"
            value={customer}
            onChange={(e) => setCustomer(e.target.value)}
          />
          <datalist id="price-list-customers">
            {customers.map((c) => (
              <option key={c.name} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Fuel">
          <select
            className={inputClass}
            value={fuel}
            onChange={(e) => setFuel(e.target.value)}
          >
            <option value="">Choose a fuel</option>
            {labels.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </Field>
        <Field
          label={`Price a litre (${currency})`}
          hint={
            fuel && normal(fuel)
              ? `Pump price ${formatNumber(normal(fuel)!, 2)}`
              : undefined
          }
        >
          <input
            className={inputClass}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Field>
        <button type="submit" className="btn btn-primary">
          <Plus size={16} /> Save price
        </button>
      </form>
      {rules.length === 0 ? (
        <Empty>No agreed prices. Everyone pays the pump price.</Empty>
      ) : (
        <ul className="card divide-y divide-gray-200 dark:divide-gray-700">
          {rules.map((r) => {
            const d = gap(r);
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{r.customer}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {r.fuelType}
                    {d === null
                      ? ", not in your fuel list, so never used"
                      : d === 0
                        ? ", same as the pump price"
                        : `, ${currency} ${formatNumber(Math.abs(d), 2)} ${d < 0 ? "below" : "above"} the pump price`}
                  </span>
                </span>
                <span className="font-bold tabular-nums">
                  {currency} {formatNumber(r.price, 2)}
                </span>
                <button
                  type="button"
                  aria-label={`Change the price of ${r.customer}`}
                  className="p-2"
                  onClick={() => {
                    setCustomer(r.customer);
                    setFuel(labels.includes(r.fuelType) ? r.fuelType : "");
                    setPrice(String(r.price));
                  }}
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`Delete the price of ${r.customer}`}
                  className="p-2 text-red-600"
                  onClick={() =>
                    setRules((list) =>
                      (list || []).filter((x) => x.id !== r.id),
                    )
                  }
                >
                  <Trash2 size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

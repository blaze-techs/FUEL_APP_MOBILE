/* Generator / Power Fuel Tracker: how long the fuel lasts, what went in, what
 * the gauge showed, and what the generator really burns. Kept per station in
 * `generator_fuel_tracker`; the sums are in lib/generator.ts. */
import {
  Clock,
  Download,
  Droplets,
  Fuel,
  Gauge,
  Pencil,
  Plus,
  Printer,
  Settings2,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import PowerInterruptionLog from "@/react-app/components/PowerInterruptionLog";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  closestPreset,
  DS20X5S,
  forecast,
  fromFile,
  lastLevel,
  newGenerator,
  presetsFor,
  refuelMismatch,
  savedGenerators,
  stretches,
  tankFromRefuels,
  time,
  totals,
  type Fueling,
  type Generator,
  type HoursFrom,
  type LoadPreset,
  type Outage,
  type Reading,
} from "@/react-app/lib/generator";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

type View = "runtime" | "fuel" | "readings" | "cuts" | "setup";

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const show = (at: string | Date | null) => {
  const d = at ? new Date(at) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
};
const lasts = (hours: number) => {
  const m = Math.round(hours * 60);
  return `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
};
const newId = (kind: string) =>
  `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
const number = (s: string) => (s.trim() === "" ? NaN : Number(s));

const HOURS_FROM: Record<HoursFrom, string> = {
  meter: "hour meter",
  cuts: "power cuts logged",
  clock: "ran all the time",
  load: "estimate",
};

function Level({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <Field label={label}>
        <input
          className={inputClass}
          inputMode="decimal"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={0}
        max={100}
        step={1}
        value={Number(value) || 0}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="mt-2 w-full accent-amber-600 disabled:opacity-50"
      />
    </div>
  );
}

function Runtime({
  g,
  price,
  burn,
  change,
}: {
  g: Generator;
  price: number;
  burn: { rate: number; text: string } | null;
  change: (d: Partial<Generator>) => void;
}) {
  const currency = getCurrencySymbol();
  const last = lastLevel(g);
  const [mode, setMode] = useState<"last" | "own">("last");
  const [pct, setPct] = useState("");
  const [at, setAt] = useState(() => stamp(new Date()));
  const [since, setSince] = useState<"reading" | "now">("reading");
  const [target, setTarget] = useState(String(g.target));
  const [rate, setRate] = useState(String(g.rate));
  const [check, setCheck] = useState({ from: "", to: "", hours: "" });

  const own = mode === "own" || !last;
  const level = own ? number(pct) : last.pct;
  const goal = number(target);
  const from = own ? at : since === "now" ? stamp(new Date()) : last.at;
  const perHour = number(rate);
  const ok =
    level >= 0 && level <= 100 && goal >= 0 && goal <= 100 && perHour > 0;
  const f = ok
    ? forecast({
        pct: level,
        target: goal,
        tankL: g.tankL,
        rate: perHour,
        price,
        from,
      })
    : null;
  const load = perHour > 0 ? closestPreset(perHour, g.presets) : null;
  const keep = () => {
    if (!ok) return toastError("Enter levels from 0 to 100 and a burn rate.");
    change({ target: goal, rate: perHour });
    toastSuccess("Target and burn rate saved.");
  };

  const used = ((number(check.from) - number(check.to)) / 100) * g.tankL;
  const checked =
    used > 0 && Number(check.hours) > 0 ? used / Number(check.hours) : 0;

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 lg:grid-cols-3">
        <div className="space-y-3">
          <Field label="Fuel level as at">
            <select
              className={inputClass}
              value={own ? "own" : "last"}
              onChange={(e) => {
                const v = e.target.value as "last" | "own";
                if (v === "own" && last && !pct) setPct(String(last.pct));
                setMode(v);
              }}
            >
              <option value="last" disabled={!last}>
                {last ? "Last recorded" : "Nothing recorded yet"}
              </option>
              <option value="own">Type it in</option>
            </select>
          </Field>
          <Level
            label="Fuel level now (%)"
            value={own ? pct : String(last.pct)}
            disabled={!own}
            onChange={setPct}
          />
          {own ? (
            <Field label="Running from">
              <input
                type="datetime-local"
                className={inputClass}
                value={at}
                onChange={(e) => setAt(e.target.value)}
              />
            </Field>
          ) : (
            <Field
              label="Running from"
              hint={`${last.from === "refuel" ? "Refuel" : "Gauge reading"} of ${show(last.at)}`}
            >
              <select
                className={inputClass}
                value={since}
                onChange={(e) => setSince(e.target.value as typeof since)}
              >
                <option value="reading">The time of that level</option>
                <option value="now">Now, it did not run since</option>
              </select>
            </Field>
          )}
        </div>
        <div className="space-y-3">
          <Level
            label="Stop or refuel at (%)"
            value={target}
            onChange={setTarget}
          />
          <Field
            label="Burn rate (L/h)"
            hint={load ? `Closest to ${load.pct}% load` : undefined}
          >
            <input
              className={inputClass}
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {g.presets.map((p) => (
              <button
                key={p.pct}
                type="button"
                aria-pressed={perHour === p.rate}
                className={`rounded-lg border px-2 py-1.5 text-sm ${perHour === p.rate ? "border-amber-600 bg-amber-100 font-semibold text-amber-900" : "border-gray-300 dark:border-gray-600"}`}
                onClick={() => setRate(String(p.rate))}
              >
                {p.pct}%: {p.rate}
              </button>
            ))}
          </div>
          {burn && burn.rate !== perHour && (
            <button
              type="button"
              className="btn btn-outline w-full"
              onClick={() => setRate(String(burn.rate))}
            >
              Use measured {burn.rate} L/h ({burn.text})
            </button>
          )}
          {(goal !== g.target || perHour !== g.rate) && (
            <button
              type="button"
              className="btn btn-primary w-full"
              onClick={keep}
            >
              Save target and burn rate
            </button>
          )}
        </div>
        <div
          className="rounded-xl bg-amber-50 p-4 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
          aria-live="polite"
        >
          {f ? (
            <>
              <p className="text-sm">Fuel lasts</p>
              <p className="text-3xl font-bold tabular-nums">
                {lasts(f.hours)}
              </p>
              <p className="mt-2 text-sm">
                {f.hours === 0
                  ? "The level is at the target already. Refuel."
                  : f.stop && f.stop.getTime() < Date.now()
                    ? `If it kept running, it reached ${goal}% on ${show(f.stop)}. Read the gauge again.`
                    : `If it runs without stopping, it reaches ${goal}% on ${show(f.stop)}.`}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm tabular-nums">
                <dt>In the tank</dt>
                <dd className="text-right font-semibold">
                  {formatNumber((level / 100) * g.tankL, 2)} L
                </dd>
                <dt>To use</dt>
                <dd className="text-right font-semibold">
                  {formatNumber(f.litres, 2)} L
                </dd>
                <dt>To fill up</dt>
                <dd className="text-right font-semibold">
                  {formatNumber(((100 - level) / 100) * g.tankL, 2)} L
                </dd>
                {price > 0 && (
                  <>
                    <dt>Cost of use</dt>
                    <dd className="text-right font-semibold">
                      {currency} {formatNumber(f.cost, 2)}
                    </dd>
                    <dt>Cost an hour</dt>
                    <dd className="text-right font-semibold">
                      {currency} {formatNumber(perHour * price, 2)}
                    </dd>
                  </>
                )}
              </dl>
            </>
          ) : (
            <p className="text-sm">
              Enter the fuel level, the target and the burn rate.
            </p>
          )}
        </div>
      </div>

      <div className="card space-y-3">
        <div>
          <h3 className="font-semibold">Quick burn check</h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Read the gauge, let it run, and read it again.
          </p>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-4">
          {(
            [
              ["from", "Gauge at the start (%)"],
              ["to", "Gauge at the end (%)"],
              ["hours", "Hours it ran"],
            ] as const
          ).map(([k, label]) => (
            <Field key={k} label={label}>
              <input
                className={inputClass}
                inputMode="decimal"
                value={check[k]}
                onChange={(e) => setCheck({ ...check, [k]: e.target.value })}
              />
            </Field>
          ))}
          {checked > 0 ? (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setRate(checked.toFixed(2))}
            >
              Use {checked.toFixed(2)} L/h (
              {closestPreset(checked, g.presets).pct}% load)
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const fuelForm = (g: Generator, price: number) => ({
  at: stamp(new Date()),
  before: String(lastLevel(g)?.pct ?? ""),
  after: "",
  litres: "",
  price: price > 0 ? String(price) : "",
  note: "",
  expense: true,
});

function FuelLog({
  g,
  price,
  change,
}: {
  g: Generator;
  price: number;
  change: (d: (g: Generator) => Partial<Generator>) => void;
}) {
  const currency = getCurrencySymbol();
  const { currentStation } = useStations();
  const { user } = useAuth();
  const { setData: setExpenses } = useCloudKV<any[]>(
    "expenses_data",
    currentStation?.id,
    [],
  );
  const [form, setForm] = useState(() => fuelForm(g, price));
  const [editing, setEditing] = useState<Fueling | null>(null);
  const [deleting, setDeleting] = useState<Fueling | null>(null);
  const before = number(form.before);
  const after = number(form.after);
  const shown = ((after - before) / 100) * g.tankL;
  const list = [...g.fuelings].sort((a, b) => time(b.at) - time(a.at));

  const expenseOf = (f: Fueling) => ({
    id: f.expenseId,
    date: f.at.slice(0, 10),
    category: "fuel_purchase",
    description: `Generator fuel: ${g.name}, ${f.litres} L`,
    amount: Math.round(f.litres * f.price * 100) / 100,
    paymentMethod: "Cash",
    reference: "",
    approvedBy: user?.name || user?.email?.split("@")[0] || "",
    status: "approved",
    stationId: currentStation?.id || "default",
    createdAt: new Date().toISOString(),
  });

  const save = () => {
    const f: Fueling = {
      id: editing?.id || newId("fl"),
      at: form.at,
      before,
      after,
      litres: number(form.litres),
      price: number(form.price) || 0,
      note: form.note.trim(),
    };
    if (!Number.isFinite(time(f.at))) return toastError("Enter the time.");
    if (!(before >= 0 && before <= 100 && after >= 0 && after <= 100))
      return toastError("Enter the gauge before and after, from 0 to 100.");
    if (after <= before)
      return toastError("The gauge after filling must be higher than before.");
    if (!(f.litres > 0)) return toastError("Enter the litres put in.");
    if (
      g.fuelings.some(
        (x) =>
          x.id !== f.id &&
          x.after === f.after &&
          Math.abs(time(x.at) - time(f.at)) < 3 * 60000,
      )
    )
      return toastError("This refuel is saved already.");
    if (form.expense && f.price > 0)
      f.expenseId = editing?.expenseId || newId("exp");
    setExpenses((now) => {
      const others = (now || []).filter((e) => e.id !== editing?.expenseId);
      const had = (now || []).find((e) => e.id === editing?.expenseId);
      if (!f.expenseId) return had ? others : now;
      // Keep what was changed on it in Expenses.
      const { date, description, amount } = expenseOf(f);
      return [
        had ? { ...had, date, description, amount } : expenseOf(f),
        ...others,
      ];
    });
    change((now) => ({
      fuelings: editing
        ? now.fuelings.map((x) => (x.id === f.id ? f : x))
        : [...now.fuelings, f],
    }));
    const off = refuelMismatch(f, g.tankL);
    toastSuccess(
      off === null
        ? "Refuel saved."
        : `Refuel saved. The gauge shows ${Math.abs(off)} L ${off > 0 ? "less" : "more"} than was put in, so check the tank size.`,
    );
    setEditing(null);
    setForm({ ...fuelForm(g, price), before: String(f.after) });
  };

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });

  return (
    <div className="space-y-4">
      <form
        className="card space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h3 className="font-semibold">
          {editing ? "Change refuel" : "Add a refuel"}
        </h3>
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="When">
            <input
              type="datetime-local"
              className={inputClass}
              value={form.at}
              onChange={set("at")}
            />
          </Field>
          <Field label="Gauge before (%)">
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.before}
              onChange={set("before")}
            />
          </Field>
          <Field label="Gauge after (%)">
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.after}
              onChange={set("after")}
            />
          </Field>
          <Field
            label="Litres put in"
            hint={
              shown > 0 ? (
                <button
                  type="button"
                  className="underline"
                  onClick={() => setForm({ ...form, litres: shown.toFixed(2) })}
                >
                  The gauge rise is {shown.toFixed(2)} L. Use it
                </button>
              ) : undefined
            }
          >
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.litres}
              onChange={set("litres")}
            />
          </Field>
          <Field label={`Price a litre (${currency})`}>
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.price}
              onChange={set("price")}
            />
          </Field>
          <Field label="Note">
            <input
              className={inputClass}
              value={form.note}
              onChange={set("note")}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.expense}
            onChange={(e) => setForm({ ...form, expense: e.target.checked })}
          />
          Keep the cost in Expenses too
          {number(form.litres) * number(form.price) > 0 &&
            ` (${currency} ${formatNumber(number(form.litres) * number(form.price), 2)})`}
        </label>
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary">
            {editing ? "Save changes" : "Save refuel"}
          </button>
          {editing && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setEditing(null);
                setForm(fuelForm(g, price));
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {list.length === 0 ? (
        <Empty>No refuels yet.</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-left dark:border-gray-600">
                <th className="p-2">When</th>
                <th className="p-2 text-right">Before</th>
                <th className="p-2 text-right">After</th>
                <th className="p-2 text-right">Litres</th>
                <th className="p-2 text-right">Price</th>
                <th className="p-2 text-right">Cost</th>
                <th className="p-2">Note</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {list.map((f) => {
                const off = refuelMismatch(f, g.tankL);
                return (
                  <tr
                    key={f.id}
                    className="border-b border-gray-100 dark:border-gray-800"
                  >
                    <td className="whitespace-nowrap p-2">{show(f.at)}</td>
                    <td className="p-2 text-right">{f.before}%</td>
                    <td className="p-2 text-right">{f.after}%</td>
                    <td className="p-2 text-right">
                      {formatNumber(f.litres, 2)}
                      {off !== null && (
                        <span className="block text-xs text-amber-700 dark:text-amber-400">
                          gauge says {formatNumber(f.litres - off, 2)}
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-right">
                      {formatNumber(f.price, 2)}
                    </td>
                    <td className="p-2 text-right">
                      {formatNumber(f.litres * f.price, 2)}
                    </td>
                    <td className="p-2">{f.note}</td>
                    <td className="whitespace-nowrap p-2 text-right">
                      <button
                        type="button"
                        className="p-2"
                        aria-label={`Change the refuel of ${show(f.at)}`}
                        onClick={() => {
                          setEditing(f);
                          setForm({
                            at: f.at,
                            before: String(f.before),
                            after: String(f.after),
                            litres: String(f.litres),
                            price: String(f.price || ""),
                            note: f.note,
                            expense: Boolean(f.expenseId),
                          });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        type="button"
                        className="p-2 text-red-600"
                        aria-label={`Delete the refuel of ${show(f.at)}`}
                        onClick={() => setDeleting(f)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {deleting && (
        <Ask
          title="Delete this refuel?"
          yes="Delete refuel"
          onNo={() => setDeleting(null)}
          onYes={() => {
            change((now) => ({
              fuelings: now.fuelings.filter((x) => x.id !== deleting.id),
            }));
            if (deleting.expenseId)
              setExpenses((now) =>
                (now || []).filter((e) => e.id !== deleting.expenseId),
              );
            if (editing?.id === deleting.id) {
              setEditing(null);
              setForm(fuelForm(g, price));
            }
            setDeleting(null);
            toastSuccess("Refuel deleted.");
          }}
        >
          {show(deleting.at)}, {deleting.litres} L.
          {deleting.expenseId && " Its entry in Expenses goes too."}
        </Ask>
      )}
    </div>
  );
}

const readForm = () => ({
  at: stamp(new Date()),
  pct: "",
  meter: "",
  ran: false,
  note: "",
});

function Readings({
  g,
  rows,
  change,
}: {
  g: Generator;
  rows: ReturnType<typeof stretches>;
  change: (d: (g: Generator) => Partial<Generator>) => void;
}) {
  const [form, setForm] = useState(readForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Reading | null>(null);

  const save = () => {
    const pct = number(form.pct);
    const meter = form.meter.trim() === "" ? null : Number(form.meter);
    if (!Number.isFinite(time(form.at))) return toastError("Enter the time.");
    if (!(pct >= 0 && pct <= 100))
      return toastError("Enter the gauge from 0 to 100.");
    if (meter !== null && !(meter >= 0))
      return toastError("Enter the hour meter as a number, or leave it empty.");
    const others = g.readings.filter((r) => r.id !== editing);
    if (
      others.some(
        (r) =>
          r.pct === pct && Math.abs(time(r.at) - time(form.at)) < 3 * 60000,
      )
    )
      return toastError("This reading is saved already.");
    if (meter !== null) {
      const t = time(form.at);
      const early = others.some(
        (r) => r.meter !== null && time(r.at) < t && r.meter > meter,
      );
      const late = others.some(
        (r) => r.meter !== null && time(r.at) > t && r.meter < meter,
      );
      if (early || late)
        return toastError(
          `The hour meter only goes up. It was ${early ? "higher before" : "lower after"} this.`,
        );
    }
    const r: Reading = {
      id: editing || newId("tr"),
      at: form.at,
      pct,
      meter,
      ran: form.ran,
      note: form.note.trim(),
    };
    change((now) => ({
      readings: editing
        ? now.readings.map((x) => (x.id === editing ? r : x))
        : [...now.readings, r],
    }));
    setEditing(null);
    setForm(readForm());
    toastSuccess("Reading saved.");
  };

  return (
    <div className="space-y-4">
      <form
        className="card space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h3 className="font-semibold">
          {editing ? "Change reading" : "Add a gauge reading"}
        </h3>
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="When">
            <input
              type="datetime-local"
              className={inputClass}
              value={form.at}
              onChange={(e) => setForm({ ...form, at: e.target.value })}
            />
          </Field>
          <Field label="Gauge (%)">
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.pct}
              onChange={(e) => setForm({ ...form, pct: e.target.value })}
            />
          </Field>
          <Field label="Hour meter" hint="From the generator, if it has one">
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.meter}
              onChange={(e) => setForm({ ...form, meter: e.target.value })}
            />
          </Field>
          <Field label="Note">
            <input
              className={inputClass}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.ran}
            onChange={(e) => setForm({ ...form, ran: e.target.checked })}
          />
          It ran all the time since the level before this one
        </label>
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary">
            {editing ? "Save changes" : "Save reading"}
          </button>
          {editing && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setEditing(null);
                setForm(readForm());
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {rows.length > 1 && (
        <div className="card">
          <h3 className="mb-2 font-semibold">Fuel level</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={rows
                  .slice(-60)
                  .map((r) => ({ t: time(r.at), level: r.pct }))}
                margin={{ top: 5, right: 10, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis
                  dataKey="t"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={(t) =>
                    new Date(t).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                    })
                  }
                  tick={{ fontSize: 12 }}
                />
                <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 12 }} />
                <Tooltip
                  labelFormatter={(t) => show(new Date(Number(t)))}
                  formatter={(v) => [`${v}%`, "Level"]}
                />
                <Line
                  dataKey="level"
                  stroke="#d97706"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <Empty>
          No readings yet. Two of them show what the generator burns.
        </Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="border-b border-gray-300 text-left dark:border-gray-600">
                <th className="p-2">When</th>
                <th className="p-2 text-right">Gauge</th>
                <th className="p-2 text-right">Used</th>
                <th className="p-2 text-right">Hours run</th>
                <th className="p-2 text-right">Burn</th>
                <th className="p-2 text-right">Hour meter</th>
                <th className="p-2">Note</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {[...rows].reverse().map((r) => {
                const own = g.readings.find((x) => x.id === r.id);
                return (
                  <tr
                    key={r.id}
                    className="border-b border-gray-100 dark:border-gray-800"
                  >
                    <td className="whitespace-nowrap p-2">
                      {show(r.at)}
                      {r.from === "refuel" && (
                        <span className="block text-xs text-gray-600 dark:text-gray-300">
                          refuel
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-right">{r.pct}%</td>
                    <td className="p-2 text-right">
                      {r.rose ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          rose {formatNumber(r.rose, 2)} L, refuel missing?
                        </span>
                      ) : r.used === null ? (
                        ""
                      ) : (
                        `${formatNumber(r.used, 2)} L`
                      )}
                    </td>
                    <td className="p-2 text-right">
                      {r.hours !== null && (
                        <>
                          {lasts(r.hours)}
                          <span className="block text-xs text-gray-600 dark:text-gray-300">
                            {HOURS_FROM[r.hoursFrom!]}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="p-2 text-right">
                      {r.burn !== null && (
                        <>
                          {formatNumber(r.burn, 2)} L/h
                          <span className="block text-xs text-gray-600 dark:text-gray-300">
                            near {r.load?.pct}% load
                          </span>
                        </>
                      )}
                    </td>
                    <td className="p-2 text-right">{r.meter ?? ""}</td>
                    <td className="p-2">{r.note}</td>
                    <td className="whitespace-nowrap p-2 text-right">
                      {own && (
                        <>
                          <button
                            type="button"
                            className="p-2"
                            aria-label={`Change the reading of ${show(r.at)}`}
                            onClick={() => {
                              setEditing(own.id);
                              setForm({
                                at: own.at,
                                pct: String(own.pct),
                                meter:
                                  own.meter === null ? "" : String(own.meter),
                                ran: Boolean(own.ran),
                                note: own.note,
                              });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            type="button"
                            className="p-2 text-red-600"
                            aria-label={`Delete the reading of ${show(r.at)}`}
                            onClick={() => setDeleting(own)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {deleting && (
        <Ask
          title="Delete this reading?"
          yes="Delete reading"
          onNo={() => setDeleting(null)}
          onYes={() => {
            change((now) => ({
              readings: now.readings.filter((x) => x.id !== deleting.id),
            }));
            if (editing === deleting.id) {
              setEditing(null);
              setForm(readForm());
            }
            setDeleting(null);
            toastSuccess("Reading deleted.");
          }}
        >
          {show(deleting.at)}, {deleting.pct}%.
        </Ask>
      )}
    </div>
  );
}

function Setup({
  g,
  change,
  onDelete,
}: {
  g: Generator;
  change: (d: (g: Generator) => Partial<Generator>) => void;
  onDelete: () => void;
}) {
  const fuels = useStationFuelTypes();
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(g.name);
  const [kva, setKva] = useState(String(g.kva));
  const [fuel, setFuel] = useState(g.fuel);
  const [tank, setTank] = useState(String(g.tankL));
  const [presets, setPresets] = useState(() =>
    g.presets.map((p) => String(p.rate)),
  );
  const measured = tankFromRefuels(g.fuelings);

  const save = () => {
    const rates = presets.map(Number);
    if (!name.trim()) return toastError("Enter a name.");
    if (!(Number(kva) > 0 && Number(tank) > 0))
      return toastError("Enter the size and the tank in numbers above 0.");
    if (rates.some((r, i) => !(r > 0) || (i && r < rates[i - 1])))
      return toastError("Each load must burn more than the one before it.");
    change(() => ({
      name: name.trim(),
      kva: Number(kva),
      fuel,
      tankL: Number(tank),
      presets: g.presets.map((p, i): LoadPreset => ({
        pct: p.pct,
        rate: rates[i],
      })),
    }));
    toastSuccess("Generator saved.");
  };

  const load = async (f: File) => {
    try {
      const raw = JSON.parse(await f.text());
      const { generator, added } = fromFile(raw, g);
      if (!added) return toastError("No new refuels or readings in this file.");
      change(() => generator);
      setTank(String(generator.tankL));
      toastSuccess(`${added} refuels and readings added.`);
    } catch {
      toastError("This is not a file from the generator dashboard.");
    }
  };
  const backup = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(g, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `generator-${g.name.replace(/[^\w]+/g, "-")}-${stamp(new Date()).slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Name">
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Size (kVA)">
            <input
              className={inputClass}
              inputMode="decimal"
              value={kva}
              onChange={(e) => setKva(e.target.value)}
            />
          </Field>
          <Field label="Fuel">
            <select
              className={inputClass}
              value={fuel}
              onChange={(e) => setFuel(e.target.value)}
            >
              {[
                ...new Set([
                  fuel,
                  "diesel",
                  ...fuels.activeFuelTypes.map((f) => f.name),
                ]),
              ].map((f) => (
                <option key={f} value={f}>
                  {fuels.labelOf(f) || f}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Tank (L)"
            hint={
              measured ? (
                <button
                  type="button"
                  className="text-left underline"
                  onClick={() => setTank(String(measured.litres))}
                >
                  {measured.litres} L by {measured.refuels}{" "}
                  {measured.refuels === 1 ? "refuel" : "refuels"}. Use it
                </button>
              ) : (
                "Refuels will show the real size"
              )
            }
          >
            <input
              className={inputClass}
              inputMode="decimal"
              value={tank}
              onChange={(e) => setTank(e.target.value)}
            />
          </Field>
        </div>
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Burn at each load (L/h)</h3>
            <button
              type="button"
              className="text-sm underline"
              onClick={() =>
                setPresets(presetsFor(Number(kva)).map((p) => String(p.rate)))
              }
            >
              Typical for {Number(kva) || DS20X5S.kva} kVA
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {g.presets.map((p, i) => (
              <Field key={p.pct} label={`${p.pct}% load`}>
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={presets[i]}
                  onChange={(e) =>
                    setPresets(
                      presets.map((x, j) => (j === i ? e.target.value : x)),
                    )
                  }
                />
              </Field>
            ))}
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={save}>
          Save generator
        </button>
      </div>
      <div className="card flex flex-wrap items-center gap-2">
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label="File from the generator dashboard"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void load(f);
          }}
        />
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => file.current?.click()}
        >
          <Upload size={16} /> Import dashboard file
        </button>
        <button type="button" className="btn btn-outline" onClick={backup}>
          <Download size={16} /> Backup
        </button>
        <button
          type="button"
          className="btn btn-outline text-red-700 dark:text-red-400"
          onClick={onDelete}
        >
          <Trash2 size={16} /> Delete generator
        </button>
      </div>
    </div>
  );
}

export default function GeneratorFuelTracker() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol();
  const fuels = useStationFuelTypes(stationId);
  const { data, setData } = useCloudKV<unknown[]>(
    "generator_fuel_tracker",
    stationId,
    [],
  );
  const { data: outages } = useCloudKV<Outage[]>(
    "power_outages",
    stationId,
    [],
  );
  const list = useMemo(() => savedGenerators(data), [data]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [view, setView] = useState<View>("runtime");
  const [deleting, setDeleting] = useState(false);
  const period = useReportPeriod();
  useSubTabDeepLink("generator", setView);

  const g = list.find((x) => x.id === chosen) || list[0];
  const rows = useMemo(
    () => (g ? stretches(g, Array.isArray(outages) ? outages : []) : []),
    [g, outages],
  );
  const price = (g && fuels.getPriceFor(g.fuel)) || 0;
  const t = g ? totals(g, rows, period.from, period.to) : null;
  const all = g ? totals(g, rows, "0000", "9999") : null;
  const last = g ? lastLevel(g) : null;

  const change = (d: (g: Generator) => Partial<Generator>) =>
    setData((now) =>
      savedGenerators(now).map((x) => (x.id === g.id ? { ...x, ...d(x) } : x)),
    );
  const add = () => {
    const x = newGenerator({
      name: list.length ? `Generator ${list.length + 1}` : DS20X5S.name,
    });
    setData((now) => [...savedGenerators(now), x]);
    setChosen(x.id);
    setView("setup");
  };
  const csv = () =>
    downloadCsv(`generator-${period.from}-to-${period.to}.csv`, [
      [
        "When",
        "What",
        "Gauge %",
        "Litres in",
        "Price",
        "Cost",
        "Litres used",
        "Hours run",
        "Hours from",
        "L/h",
        "Hour meter",
        "Note",
      ],
      ...rows
        .filter(
          (r) =>
            r.at.slice(0, 10) >= period.from && r.at.slice(0, 10) <= period.to,
        )
        .map((r) => {
          const f = g.fuelings.find((x) => x.id === r.id);
          return [
            r.at.replace("T", " "),
            f ? "Refuel" : "Reading",
            r.pct,
            f?.litres,
            f?.price,
            f ? Math.round(f.litres * f.price * 100) / 100 : "",
            r.used,
            r.hours,
            r.hoursFrom ? HOURS_FROM[r.hoursFrom] : "",
            r.burn,
            r.meter,
            r.note,
          ];
        }),
    ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-3 text-2xl font-bold">
            <Zap size={24} className="text-amber-600 dark:text-amber-400" />
            Generator / Power Fuel Tracker
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            How long the fuel lasts, what went in and what it burns.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={add}>
          <Plus size={16} /> Add generator
        </button>
      </div>

      {list.length > 1 && (
        <Field label="Generator" className="max-w-sm">
          <select
            className={inputClass}
            value={g?.id}
            onChange={(e) => setChosen(e.target.value)}
          >
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}, {x.kva} kVA
              </option>
            ))}
          </select>
        </Field>
      )}

      <SubTabBar
        host="generator"
        tabs={[
          { id: "runtime", label: "Runtime & Target", icon: Clock },
          { id: "fuel", label: "Fueling Log", icon: Fuel },
          { id: "readings", label: "Level Readings", icon: Gauge },
          { id: "cuts", label: "Power Cuts", icon: Zap },
          { id: "setup", label: "Generator Setup", icon: Settings2 },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />

      {view === "cuts" ? (
        <PowerInterruptionLog />
      ) : !g ? (
        <div className="card space-y-3 text-center">
          <Droplets className="mx-auto text-amber-600" size={32} />
          <p>Add your generator first. It starts with the Potise DS20X5S.</p>
          <button type="button" className="btn btn-primary" onClick={add}>
            <Plus size={16} /> Add generator
          </button>
        </div>
      ) : (
        <>
          {view !== "setup" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <PeriodPicker
                  value={period.period}
                  onChange={period.setPeriod}
                />
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!rows.length}
                  onClick={csv}
                >
                  <Download size={16} /> CSV
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => window.print()}
                >
                  <Printer size={16} /> Print
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <Stat
                  label="Level now"
                  value={last ? `${last.pct}%` : "Not read"}
                  note={
                    last
                      ? `${formatNumber((last.pct / 100) * g.tankL, 2)} of ${g.tankL} L, ${show(last.at)}`
                      : undefined
                  }
                  tone={last && last.pct <= g.target ? "bad" : "plain"}
                />
                <Stat
                  label="Fuel put in"
                  value={`${formatNumber(t!.litres, 2)} L`}
                  note={`${currency} ${formatNumber(t!.cost, 2)}`}
                />
                <Stat
                  label="Fuel used"
                  value={`${formatNumber(t!.used, 2)} L`}
                />
                <Stat label="Hours run" value={lasts(t!.hours)} />
                <Stat
                  label="Measured burn"
                  value={
                    all!.burn ? `${formatNumber(all!.burn, 2)} L/h` : "Not yet"
                  }
                  note={
                    all!.burn
                      ? `near ${closestPreset(all!.burn, g.presets).pct}% load, all readings`
                      : "Needs hour meter, power cuts or a full run"
                  }
                />
              </div>
            </div>
          )}
          {view === "runtime" ? (
            <Runtime
              key={`${g.id}:${g.target}:${g.rate}`}
              g={g}
              price={price}
              burn={
                all?.burn ? { rate: all.burn, text: "average so far" } : null
              }
              change={(d) => change(() => d)}
            />
          ) : view === "fuel" ? (
            <FuelLog
              key={`${g.id}:${price}`}
              g={g}
              price={price}
              change={change}
            />
          ) : view === "readings" ? (
            <Readings key={g.id} g={g} rows={rows} change={change} />
          ) : view === "setup" ? (
            <Setup
              key={g.id}
              g={g}
              change={change}
              onDelete={() => setDeleting(true)}
            />
          ) : null}
        </>
      )}
      {deleting && g && (
        <Ask
          title={`Delete ${g.name}?`}
          yes="Delete generator"
          onNo={() => setDeleting(false)}
          onYes={() => {
            setData((now) => savedGenerators(now).filter((x) => x.id !== g.id));
            setDeleting(false);
            setChosen(null);
            toastSuccess("Generator deleted.");
          }}
        >
          Its {g.fuelings.length} refuels and {g.readings.length} readings are
          deleted for good. Costs in Expenses stay.
        </Ask>
      )}
    </div>
  );
}

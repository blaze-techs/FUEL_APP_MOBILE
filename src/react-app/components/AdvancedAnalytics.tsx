/**
 * Analytics: how sales go. Fuel comes from the saved shifts and the shop from
 * the till, as in Reports, so the figures agree.
 */
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Download, TrendingUp } from "lucide-react";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import SubTabBar from "@/react-app/components/SubTabBar";
import { Empty, Stat } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { fuelMix, soldShifts } from "@/react-app/lib/fuel-sales";
import { loadShopSales, type ShopSale } from "@/react-app/lib/shop-sales";
import {
  addDay,
  ahead,
  byDay,
  byWeekday,
  changeOf,
  rangeBefore,
  totalOf,
  type DayTotal,
} from "@/react-app/lib/trends";
import { formatNumber } from "@/react-app/utils/formatUtils";

type View = "analytics" | "outlook";
const TABS = [
  { id: "analytics", label: "How it went", icon: TrendingUp },
  { id: "outlook", label: "The next days", icon: CalendarDays },
];
const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const h3 = "mb-2 font-semibold text-gray-900 dark:text-white";
const text = "text-sm text-gray-700 dark:text-gray-200";

/** Shop sales between two days; null while they are being read. */
function useShop(stationId: string | undefined, from: string, to: string) {
  const [shop, setShop] = useState<{
    sales: ShopSale[];
    incomplete: boolean;
  } | null>(null);
  useEffect(() => {
    let off = false;
    setShop(null);
    if (!stationId) return;
    void loadShopSales(stationId, from, to)
      .catch(() => ({ sales: [], incomplete: true }))
      .then((r) => !off && setShop(r));
    return () => {
      off = true;
    };
  }, [stationId, from, to]);
  return shop;
}

export default function AdvancedAnalytics() {
  const [view, setView] = useState<View>("analytics");
  useSubTabDeepLink("analytics", (v: string) =>
    setView((v === "enhanced" ? "outlook" : v) as View),
  );
  const { state } = useFuel();
  const { currentStation } = useStations();
  const symbol = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const money = (n: number) => `${symbol} ${formatNumber(n, 0)}`;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Analytics
        </h2>
        <p className={text}>How sales go, and what the next days may bring.</p>
      </div>
      <SubTabBar
        host="analytics"
        tabs={TABS}
        active={view}
        onChange={(v) => setView(v as View)}
      />
      {view === "analytics" && <HowItWent money={money} />}
      {view === "outlook" && <NextDays money={money} />}
    </div>
  );
}

function HowItWent({ money }: { money: (n: number) => string }) {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const period = useReportPeriod();
  // "Everything" starts at the first shift, or it would compare with nothing.
  const first = useMemo(
    () => soldShifts(state.salesHistory)[0]?.date || todayLocalISO(),
    [state.salesHistory],
  );
  const from = period.period === "all" ? first : period.from;
  const before = rangeBefore(from, period.to);
  const shop = useShop(currentStation?.id, before.from, period.to);
  const now = useMemo(
    () => soldShifts(state.salesHistory, from, period.to),
    [state.salesHistory, from, period.to],
  );
  const old = useMemo(
    () => soldShifts(state.salesHistory, before.from, before.to),
    [state.salesHistory, before.from, before.to],
  );
  const shopNow = (shop?.sales || []).filter((s) => s.date >= from);
  const shopOld = (shop?.sales || []).filter((s) => s.date < from);
  const days = byDay(now, shopNow);
  const sum = (l: Array<{ amount: number }>) =>
    l.reduce((n, x) => n + x.amount, 0);
  const litres = (l: Array<{ litres: number }>) =>
    l.reduce((n, x) => n + x.litres, 0);
  const total = sum(now) + sum(shopNow);
  const totalOld = sum(old) + sum(shopOld);
  const compare = (a: number, b: number) => {
    const c = changeOf(a, b);
    return c === null
      ? "nothing to compare with"
      : `${c >= 0 ? "+" : ""}${c.toFixed(1)}% on the ${before.days === 1 ? "day" : `${before.days} days`} before`;
  };
  const mix = fuelMix(now);
  const week = byWeekday(days);
  const most = Math.max(...week.map((w) => w.average), 1);
  const best = [...days].sort((a, b) => totalOf(b) - totalOf(a))[0];
  const half = (["Day", "Night"] as const).map((s) => ({
    s,
    amount: sum(now.filter((x) => x.shift === s)),
  }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <PeriodPicker value={period.period} onChange={period.setPeriod} />
        <button
          type="button"
          className="btn btn-outline"
          disabled={!days.length}
          onClick={() =>
            downloadCsv(`sales-by-day-${from}-${period.to}.csv`, [
              ["Date", "Fuel", "Litres", "Shop", "Total"],
              ...days.map((d) => [
                d.date,
                d.fuel,
                d.litres,
                d.shop,
                totalOf(d),
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
      </div>
      {shop?.incomplete && (
        <p role="alert" className={`${box} p-3 ${text}`}>
          Part of the shop sales could not be read, so the shop figures can be
          too low.
        </p>
      )}
      {!days.length ? (
        <Empty>
          {shop ? "There are no sales in this time." : "Reading the sales…"}
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Stat
              label="Sales"
              value={money(total)}
              note={compare(total, totalOld)}
            />
            <Stat
              label="Fuel"
              value={`${formatNumber(litres(now), 0)} L`}
              note={compare(litres(now), litres(old))}
            />
            <Stat
              label="A day on average"
              value={money(total / days.length)}
              note={`${days.length} ${days.length === 1 ? "day" : "days"} with sales`}
            />
            <Stat
              label="Best day"
              value={money(totalOf(best))}
              note={new Date(`${best.date}T12:00:00`).toLocaleDateString()}
            />
          </div>
          <section className={box}>
            <h3 className={h3}>Day by day</h3>
            <Bars days={days} money={money} />
          </section>
          <div className="grid gap-4 md:grid-cols-2">
            <section className={box}>
              <h3 className={h3}>Which fuel</h3>
              <ul className="space-y-2">
                {mix.rows.map((r) => (
                  <Line
                    key={r.fuel}
                    name={r.fuel}
                    share={mix.amount ? r.amount / mix.amount : 0}
                    value={`${money(r.amount)}, ${formatNumber(r.litres, 0)} L`}
                  />
                ))}
              </ul>
            </section>
            <section className={box}>
              <h3 className={h3}>Which weekday, on average</h3>
              <ul className="space-y-2">
                {week.map((w) => (
                  <Line
                    key={w.name}
                    name={w.name}
                    share={w.average / most}
                    value={w.days ? money(w.average) : "no record"}
                  />
                ))}
              </ul>
            </section>
            <section className={box}>
              <h3 className={h3}>Where the money comes from</h3>
              <ul className="space-y-2">
                {[
                  ...half.map((x) => ({
                    name: `${x.s} shift`,
                    amount: x.amount,
                  })),
                  { name: "Shop", amount: sum(shopNow) },
                ].map((x) => (
                  <Line
                    key={x.name}
                    name={x.name}
                    share={total ? x.amount / total : 0}
                    value={money(x.amount)}
                  />
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Line({
  name,
  share,
  value,
}: {
  name: string;
  share: number;
  value: string;
}) {
  return (
    <li className="text-sm">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="text-gray-900 dark:text-white">{name}</span>
        <span className="tabular-nums text-gray-700 dark:text-gray-200">
          {value}
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded bg-gray-100 dark:bg-gray-700">
        <div
          className="h-full rounded bg-blue-600"
          style={{ width: `${Math.round(Math.min(1, share) * 100)}%` }}
        />
      </div>
    </li>
  );
}

/** One bar for each day, or for each week when there are many days. */
function Bars({
  days,
  money,
}: {
  days: DayTotal[];
  money: (n: number) => string;
}) {
  const [on, setOn] = useState<number | null>(null);
  const bars = useMemo(() => {
    if (days.length <= 62)
      return days.map((d) => ({
        name: new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, {
          weekday: "short",
          day: "numeric",
          month: "short",
        }),
        total: totalOf(d),
      }));
    const m = new Map<string, number>();
    for (const d of days) {
      const wd = new Date(`${d.date}T12:00:00`).getDay();
      const monday = addDay(d.date, -((wd + 6) % 7));
      m.set(monday, (m.get(monday) || 0) + totalOf(d));
    }
    return [...m].map(([k, total]) => ({
      name: `Week of ${new Date(`${k}T12:00:00`).toLocaleDateString()}`,
      total,
    }));
  }, [days]);
  const most = Math.max(...bars.map((b) => b.total), 1);
  const at = on === null ? bars.length - 1 : Math.min(on, bars.length - 1);
  return (
    <div>
      <p role="status" className={`${text} mb-2 tabular-nums`}>
        {bars[at].name}: <b>{money(bars[at].total)}</b>
      </p>
      <div className="flex h-40 items-end gap-px" role="list">
        {bars.map((b, i) => (
          <button
            key={b.name}
            type="button"
            role="listitem"
            aria-label={`${b.name}: ${money(b.total)}`}
            className="flex h-full min-w-0 max-w-12 flex-1 items-end"
            onPointerEnter={() => setOn(i)}
            onFocus={() => setOn(i)}
            onClick={() => setOn(i)}
          >
            <span
              className={`block w-full rounded-t ${i === at ? "bg-blue-500" : "bg-blue-700"}`}
              style={{ height: `${Math.max(1, (b.total / most) * 100)}%` }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

function NextDays({ money }: { money: (n: number) => string }) {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const today = todayLocalISO();
  const from = addDay(today, -56);
  const shop = useShop(currentStation?.id, from, today);
  const list = ahead(
    byDay(soldShifts(state.salesHistory, from, today), shop?.sales || []),
    today,
  );
  const known = list.filter((d) => d.expected !== null);
  const sum = known.reduce((n, d) => n + (d.expected || 0), 0);
  return (
    <div className="space-y-4">
      <p className={text}>
        Worked out from the same weekday in the last eight weeks. It does not
        know about holidays, price changes or a pump that is broken.
      </p>
      {!known.length ? (
        <Empty>
          {shop
            ? "Two records of the same weekday are needed first. Close the shifts of at least two weeks."
            : "Reading the sales…"}
        </Empty>
      ) : (
        <>
          <Stat
            label={`The next ${known.length} days together`}
            value={`about ${money(sum)}`}
          />
          <ul
            className={`${box} divide-y divide-gray-100 dark:divide-gray-700`}
          >
            {list.map((d) => (
              <li
                key={d.date}
                className="flex flex-wrap justify-between gap-x-4 py-2 text-sm"
              >
                <span className="font-medium text-gray-900 dark:text-white">
                  {new Date(`${d.date}T12:00:00`).toLocaleDateString(
                    undefined,
                    { weekday: "long", day: "numeric", month: "long" },
                  )}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {!("low" in d)
                    ? "not enough records"
                    : `about ${money(d.expected)} (${money(d.low)} to ${money(d.high)})`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

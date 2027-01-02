import { useMemo, useState } from "react";
import { ChevronLeft, Download, Gift } from "lucide-react";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import type { BranchFigures } from "@/react-app/lib/branch-figures";
import type { PlatformSettings } from "@/react-app/lib/plans";
import {
  planState,
  type SubscriptionState,
} from "@/react-app/lib/subscription-service";
import {
  founder,
  founderFile,
  money,
  onDay,
  saveCsv,
  useDo,
  useFounder,
  when,
} from "./api";
import type { PaymentRow } from "./Money";
import Records from "./Records";
import { Again, BOX, HEAD, Loaded, Page, PayTag, Tag, TEXT } from "./parts";

interface Row {
  id: string;
  name: string;
  code: string;
  place: string;
  country: string;
  currency: string;
  owner: string;
  createdAt: string;
  lastSaved: string | null;
  plan: SubscriptionState | null;
}

export function PlanTag({ plan }: { plan: SubscriptionState | null }) {
  if (!plan) return <Tag>No plan yet</Tag>;
  const s = planState(plan);
  return s === "paid" ? (
    <Tag tone="good">
      {plan.planId} until {onDay(plan.subscriptionPaidUntil)}
    </Tag>
  ) : s === "trial" ? (
    <Tag tone="warn">Trial until {onDay(plan.trialEndsAt)}</Tag>
  ) : s === "ended" ? (
    <Tag tone="bad">
      Ended {onDay(plan.subscriptionPaidUntil || plan.trialEndsAt)}
    </Tag>
  ) : (
    <Tag>Free</Tag>
  );
}

const SHOW = {
  all: "All stations",
  active: "Used this week",
  quiet: "Not used for a month",
  paid: "Paying",
  trial: "On trial",
  ended: "Trial or plan ended",
};

export default function Stations({
  id,
  open,
}: {
  id?: string;
  open: (page: string, id?: string) => void;
}) {
  return id ? (
    <One id={id} back={() => open("stations")} />
  ) : (
    <All open={(s) => open("stations", s)} />
  );
}

function All({ open }: { open: (id: string) => void }) {
  const from = useFounder<{ stations: Row[] }>("stations");
  const [find, setFind] = useState("");
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  const [most, setMost] = useState(30);
  const list = useMemo(() => {
    const q = find.trim().toLowerCase();
    const days = (s: Row) =>
      s.lastSaved ? (Date.now() - Date.parse(s.lastSaved)) / 864e5 : 9e9;
    return (from.data?.stations || []).filter((s) => {
      const p = s.plan ? planState(s.plan) : "";
      return (
        (show === "all" ||
          (show === "active" && days(s) < 7) ||
          (show === "quiet" && days(s) > 30) ||
          p === show) &&
        (!q ||
          [s.name, s.code, s.place, s.owner, s.country]
            .join(" ")
            .toLowerCase()
            .includes(q))
      );
    });
  }, [from.data, find, show]);
  return (
    <Page
      title="Stations"
      about="Open one to see its sales, its plan and its payments."
      tools={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!list.length}
            onClick={() =>
              saveCsv("fuelpro-stations.csv", [
                [
                  "Station",
                  "Code",
                  "Place",
                  "Country",
                  "Owner",
                  "Since",
                  "Last used",
                  "Plan",
                  "Until",
                ],
                ...list.map((s) => [
                  s.name,
                  s.code,
                  s.place,
                  s.country,
                  s.owner,
                  s.createdAt,
                  s.lastSaved || "",
                  s.plan ? planState(s.plan) : "",
                  s.plan?.subscriptionPaidUntil || s.plan?.trialEndsAt || "",
                ]),
              ])
            }
          >
            <Download size={16} /> Excel
          </button>
          <Again from={from} />
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          aria-label="Find a station"
          placeholder="Station, place, code or owner"
          className={`${inputClass} flex-1 basis-56`}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <select
          aria-label="Which stations"
          className={`${inputClass} !w-auto`}
          value={show}
          onChange={(e) => setShow(e.target.value as keyof typeof SHOW)}
        >
          {Object.entries(SHOW).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <Loaded from={from}>
        {() => (
          <>
            <p className={TEXT}>{list.length} stations</p>
            {!list.length && <Empty>No station fits this.</Empty>}
            <ul className="grid gap-2 md:grid-cols-2">
              {list.slice(0, most).map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => open(s.id)}
                    className={`${BOX} h-full w-full text-left text-sm hover:border-blue-600`}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <b className="break-words text-gray-900 dark:text-white">
                        {s.name}
                      </b>
                      <PlanTag plan={s.plan} />
                    </span>
                    <span className={`block ${TEXT}`}>
                      {[s.place, s.country, s.code].filter(Boolean).join(", ")}
                    </span>
                    <span className={`block break-words ${TEXT}`}>
                      {s.owner || "Owner unknown"}. Last used{" "}
                      {when(s.lastSaved)}.
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {list.length > most && (
              <button
                type="button"
                className="btn btn-outline w-full"
                onClick={() => setMost(most + 50)}
              >
                Show more
              </button>
            )}
          </>
        )}
      </Loaded>
    </Page>
  );
}

interface Detail {
  name: string;
  currency: string;
  plan: SubscriptionState;
  sales: BranchFigures;
  counts: Record<string, number>;
  payments: PaymentRow[];
}

function One({ id, back }: { id: string; back: () => void }) {
  const from = useFounder<Detail>("station", { id });
  const plans = useFounder<{ settings: PlatformSettings }>("settings");
  const { doing, run } = useDo(from.load);
  const [give, setGive] = useState({
    planId: "",
    until: "",
    note: "",
    trial: false,
  });
  const d = from.data;
  const top = Math.max(1, ...(d?.sales.days.map((x) => x.amount) || [1]));
  return (
    <Page
      title={d?.name || "Station"}
      tools={
        <>
          <button type="button" className="btn btn-outline" onClick={back}>
            <ChevronLeft size={16} /> All stations
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!d || !!doing}
            onClick={() =>
              void run(
                "file",
                () =>
                  founderFile(
                    "station-export",
                    { id },
                    `${(d?.name || "station").replace(/[^\w -]+/g, "")} ${new Date().toISOString().slice(0, 10)}.json.gz`,
                  ),
                "The backup is saved on this device.",
              )
            }
          >
            <Download size={16} /> {doing === "file" ? "Packing…" : "Backup"}
          </button>
          <Again from={from} />
        </>
      }
    >
      <Loaded from={from}>
        {(s) => (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat
                label="Sold today"
                value={money(s.sales.today, s.currency)}
              />
              <Stat
                label="Last 7 days"
                value={money(s.sales.week, s.currency)}
                note={`${money(s.sales.weekBefore, s.currency)} the week before`}
              />
              <Stat
                label="This month"
                value={money(s.sales.month, s.currency)}
                note={`${s.sales.litresMonth.toLocaleString()} L`}
              />
              <Stat
                label="Last shift saved"
                value={s.sales.lastShift || "none"}
              />
            </div>
            <section className={BOX}>
              <h3 className={HEAD}>Sales of 14 days</h3>
              <div
                className="mt-3 flex h-28 items-end gap-1"
                role="img"
                aria-label={s.sales.days
                  .map((x) => `${x.day}: ${money(x.amount, s.currency)}`)
                  .join(", ")}
              >
                {s.sales.days.map((x) => (
                  <div
                    key={x.day}
                    title={`${x.day}: ${money(x.amount, s.currency)}`}
                    className="flex-1 rounded-t bg-blue-600 dark:bg-blue-400"
                    style={{
                      height: `${Math.max(2, (x.amount / top) * 100)}%`,
                    }}
                  />
                ))}
              </div>
              <div className={`mt-1 flex justify-between ${TEXT}`}>
                <span>{s.sales.days[0].day.slice(5)}</span>
                <span>{s.sales.days[13].day.slice(5)}</span>
              </div>
            </section>
            <section className={`${BOX} space-y-3`}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={HEAD}>Plan</h3>
                <PlanTag plan={s.plan} />
              </div>
              <form
                className="grid gap-2 sm:grid-cols-4 sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    "give",
                    () =>
                      founder("plan-give", {
                        ...give,
                        id,
                        planId: give.planId || s.plan.planId,
                      }),
                    "The plan is changed.",
                  );
                }}
              >
                <Field label="Plan">
                  <select
                    className={inputClass}
                    value={give.planId || s.plan.planId}
                    onChange={(e) =>
                      setGive({ ...give, planId: e.target.value })
                    }
                  >
                    {(plans.data?.settings.plans || []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Until">
                  <input
                    type="date"
                    required
                    className={inputClass}
                    value={give.until}
                    onChange={(e) =>
                      setGive({ ...give, until: e.target.value })
                    }
                  />
                </Field>
                <Field label="Why">
                  <input
                    className={inputClass}
                    placeholder="Paid in cash, a gift…"
                    value={give.note}
                    onChange={(e) => setGive({ ...give, note: e.target.value })}
                  />
                </Field>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!!doing || !give.until}
                >
                  <Gift size={16} /> Give
                </button>
                <label
                  className={`flex items-center gap-2 sm:col-span-4 ${TEXT}`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={give.trial}
                    onChange={(e) =>
                      setGive({ ...give, trial: e.target.checked })
                    }
                  />
                  As a free trial, not as a paid plan
                </label>
              </form>
            </section>
            <section className={BOX}>
              <h3 className={HEAD}>What it keeps in the app</h3>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                {Object.entries(s.counts).map(([k, n]) => (
                  <div key={k} className="flex justify-between gap-2 text-sm">
                    <dt className={TEXT}>{k}</dt>
                    <dd className="font-medium tabular-nums text-gray-900 dark:text-white">
                      {n.toLocaleString()}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            <Records station={id} key={id} />
            <section className={`${BOX} space-y-2`}>
              <h3 className={HEAD}>Payments for the plan</h3>
              {!s.payments.length && <Empty>None yet.</Empty>}
              {s.payments.map((p) => (
                <p
                  key={p.id}
                  className={`flex flex-wrap items-center gap-2 ${TEXT}`}
                >
                  <PayTag status={p.status} /> {money(p.amount, p.currency)},{" "}
                  {p.planId}, {when(p.date)}
                </p>
              ))}
            </section>
          </>
        )}
      </Loaded>
    </Page>
  );
}

import { useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import type { Coupon, Money, Plan } from "@/react-app/lib/plans";
import { useFounder } from "./api";
import type { PaymentRow } from "./Money";
import { BOX, HEAD, Loaded, Page, Switch, Tag, TEXT } from "./parts";
import { useSettings } from "./useSettings";

const SaveBar = ({
  changed,
  saving,
  save,
}: {
  changed: boolean;
  saving: boolean;
  save: () => void;
}) => (
  <div className="sticky bottom-0 z-10 flex items-center gap-3 border-t border-gray-200 bg-gray-50/95 py-3 dark:border-gray-700 dark:bg-gray-900/95">
    <button
      type="button"
      className="btn btn-primary"
      disabled={!changed || saving}
      onClick={save}
    >
      <Save size={16} /> {saving ? "Saving…" : "Save"}
    </button>
    {changed && <span className={TEXT}>Not saved yet.</span>}
  </div>
);

export function Plans() {
  const s = useSettings("plans");
  const t = useSettings("trialDays");
  const set = (i: number, patch: Partial<Plan>) =>
    s.setDraft((d) => d && d.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  const price = (
    p: Plan,
    i: number,
    cur: Money,
    k: "monthly" | "yearly",
    v: string,
  ) => {
    const now = p.prices[cur] || { monthly: 0, yearly: null };
    const n = v === "" ? null : Number(v);
    set(i, {
      prices: {
        ...p.prices,
        [cur]:
          k === "monthly" && n == null
            ? undefined
            : { ...now, [k]: n as number },
      },
    });
  };
  return (
    <Page
      title="Plans and prices"
      about="What you write here is what every station sees and pays."
    >
      <Loaded from={s.from}>
        {() => (
          <>
            <form
              className={`${BOX} flex flex-wrap items-end gap-3`}
              onSubmit={(e) => {
                e.preventDefault();
                void t.save(`${t.draft} days`);
              }}
            >
              <Field label="Days of the free trial" className="w-44">
                <input
                  type="number"
                  min="0"
                  max="365"
                  className={inputClass}
                  value={t.draft ?? ""}
                  onChange={(e) => t.setDraft(Number(e.target.value))}
                />
              </Field>
              <button
                type="submit"
                className="btn btn-outline"
                disabled={!t.changed || t.saving}
              >
                Save
              </button>
              <p className={`${TEXT} basis-full`}>
                For stations that start from now on. A trial that runs keeps its
                days.
              </p>
            </form>
            {(s.draft || []).map((p, i) => (
              <section key={i} className={`${BOX} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={HEAD}>{p.name || "New plan"}</h3>
                  <Switch
                    on={p.on}
                    onChange={(on) => set(i, { on })}
                    label="Offered"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Name">
                    <input
                      className={inputClass}
                      value={p.name}
                      onChange={(e) => set(i, { name: e.target.value })}
                    />
                  </Field>
                  <Field label="People with access" hint="Empty: no limit">
                    <input
                      type="number"
                      min="1"
                      className={inputClass}
                      value={p.maxUsers ?? ""}
                      onChange={(e) =>
                        set(i, {
                          maxUsers: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                    />
                  </Field>
                  <Field label="Badge">
                    <input
                      className={inputClass}
                      value={p.badge || ""}
                      onChange={(e) => set(i, { badge: e.target.value })}
                    />
                  </Field>
                  <Field label="In one sentence" className="sm:col-span-3">
                    <input
                      className={inputClass}
                      value={p.description}
                      onChange={(e) => set(i, { description: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-4">
                  {(["KES", "USD"] as const).flatMap((c) =>
                    (["monthly", "yearly"] as const).map((k) => (
                      <Field
                        key={c + k}
                        label={`${c} ${k === "monthly" ? "a month" : "a year"}`}
                      >
                        <input
                          type="number"
                          min="0"
                          step={c === "KES" ? 1 : 0.01}
                          className={inputClass}
                          placeholder="not offered"
                          value={p.prices[c]?.[k] ?? ""}
                          onChange={(e) => price(p, i, c, k, e.target.value)}
                        />
                      </Field>
                    )),
                  )}
                </div>
                {p.on && !p.prices.KES && (
                  <p className="text-sm text-amber-800 dark:text-amber-300">
                    Without a price in KES this plan cannot be paid by M-PESA.
                  </p>
                )}
                <Field label="What is in it, one on each line">
                  <textarea
                    rows={Math.max(3, p.features.length)}
                    className={inputClass}
                    value={p.features.join("\n")}
                    onChange={(e) =>
                      set(i, { features: e.target.value.split("\n") })
                    }
                  />
                </Field>
              </section>
            ))}
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                s.setDraft((d) => [
                  ...(d || []),
                  {
                    id: `plan-${Date.now().toString(36)}`,
                    name: "",
                    description: "",
                    features: [],
                    maxUsers: null,
                    on: false,
                    prices: {},
                  },
                ])
              }
            >
              <Plus size={16} /> Another plan
            </button>
            <p className={TEXT}>
              A plan that stations already have is not deleted. Switch off
              "Offered" and nobody can choose it any more.
            </p>
            <SaveBar
              changed={s.changed}
              saving={s.saving}
              save={() => void s.save("plans and prices")}
            />
          </>
        )}
      </Loaded>
    </Page>
  );
}

export function Ways() {
  const s = useSettings("ways");
  const d = s.draft;
  const open = s.from.data?.open;
  const said = (on: boolean | undefined) =>
    on ? <Tag tone="good">Stations can use it</Tag> : <Tag>Not open</Tag>;
  return (
    <Page
      title="Ways to pay"
      about="How the stations pay you for their plans. This is your money, not the stations' own."
    >
      <Loaded from={s.from}>
        {(a) =>
          d && (
            <>
              <section className={`${BOX} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={HEAD}>To your own number</h3>
                  {said(open?.manual)}
                </div>
                <p className={TEXT}>
                  Works today, without any company in between. The station pays
                  to your till, paybill or bank and sends the code. You look it
                  up and press "It came in" under Payments.
                </p>
                <Switch
                  on={d.manual.on}
                  onChange={(on) =>
                    s.setDraft({ ...d, manual: { ...d.manual, on } })
                  }
                  label="Offer it"
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      ["till", "M-PESA till (Buy Goods)"],
                      ["paybill", "M-PESA paybill"],
                      ["account", "Account for the paybill"],
                      ["bank", "Bank, account name and number"],
                    ] as const
                  ).map(([k, label]) => (
                    <Field key={k} label={label}>
                      <input
                        className={inputClass}
                        value={d.manual[k]}
                        onChange={(e) =>
                          s.setDraft({
                            ...d,
                            manual: { ...d.manual, [k]: e.target.value },
                          })
                        }
                      />
                    </Field>
                  ))}
                  <Field
                    label="What else they should know"
                    className="sm:col-span-2"
                  >
                    <input
                      className={inputClass}
                      value={d.manual.note}
                      onChange={(e) =>
                        s.setDraft({
                          ...d,
                          manual: { ...d.manual, note: e.target.value },
                        })
                      }
                    />
                  </Field>
                </div>
                {d.manual.on &&
                  !d.manual.till &&
                  !d.manual.paybill &&
                  !d.manual.bank && (
                    <p className="text-sm text-amber-800 dark:text-amber-300">
                      Write at least one number, or there is nowhere to pay.
                    </p>
                  )}
              </section>
              <section className={`${BOX} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={HEAD}>M-PESA request to their phone</h3>
                  {said(open?.mpesa)}
                </div>
                <p className={TEXT}>
                  They enter their PIN and the plan starts by itself.
                </p>
                <Switch
                  on={d.mpesa.on}
                  disabled={!a.daraja}
                  onChange={(on) => s.setDraft({ ...d, mpesa: { on } })}
                  label="Offer it"
                  note={
                    a.daraja
                      ? undefined
                      : "Your Safaricom Daraja keys are not on the server yet. Health shows which ones are missing."
                  }
                />
              </section>
              <section className={`${BOX} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={HEAD}>Card, through Paystack</h3>
                  {said(open?.card)}
                </div>
                <Switch
                  on={d.card.on}
                  onChange={(on) =>
                    s.setDraft({ ...d, card: { ...d.card, on } })
                  }
                  label="Offer it"
                  note={
                    d.card.on && !open?.card
                      ? "The key of Paystack is not on the server yet, so it stays closed."
                      : undefined
                  }
                />
                <Field
                  label="Money"
                  className="w-56"
                  hint="Paystack in Kenya takes KES. USD needs their permission."
                >
                  <select
                    className={inputClass}
                    value={d.card.currency}
                    onChange={(e) =>
                      s.setDraft({
                        ...d,
                        card: { ...d.card, currency: e.target.value as Money },
                      })
                    }
                  >
                    <option value="KES">Kenya shillings (KES)</option>
                    <option value="USD">US dollars (USD)</option>
                  </select>
                </Field>
              </section>
              <SaveBar
                changed={s.changed}
                saving={s.saving}
                save={() => void s.save("ways to pay")}
              />
            </>
          )
        }
      </Loaded>
    </Page>
  );
}

const FRESH = { code: "", percent: "", until: "", maxUses: "" };
export function Coupons() {
  const s = useSettings("coupons");
  const pay = useFounder<{ payments: PaymentRow[] }>("payments");
  const [n, setN] = useState(FRESH);
  const used = (code: string) =>
    (pay.data?.payments || []).filter(
      (p) => p.coupon === code && p.status === "success",
    ).length;
  const list = s.draft || [];
  const put = (next: Coupon[], what: string) => s.save(what, next);
  return (
    <Page
      title="Coupons"
      about="A code that makes a plan cheaper. The server works out the price, so it cannot be tricked."
    >
      <form
        className={`${BOX} grid gap-3 sm:grid-cols-5 sm:items-end`}
        onSubmit={(e) => {
          e.preventDefault();
          const code = n.code.trim().toUpperCase();
          void put(
            [
              ...list.filter((c) => c.code !== code),
              {
                code,
                percent: Number(n.percent),
                until: n.until,
                maxUses: Number(n.maxUses) || 0,
                on: true,
              },
            ],
            `coupon ${code}`,
          ).then((ok) => ok && setN(FRESH));
        }}
      >
        <Field label="Code">
          <input
            required
            pattern="[A-Za-z0-9\-]{3,30}"
            title="3 to 30 letters, numbers or -"
            className={inputClass}
            value={n.code}
            onChange={(e) => setN({ ...n, code: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="Percent off">
          <input
            required
            type="number"
            min="1"
            max="100"
            className={inputClass}
            value={n.percent}
            onChange={(e) => setN({ ...n, percent: e.target.value })}
          />
        </Field>
        <Field label="Last day">
          <input
            type="date"
            className={inputClass}
            value={n.until}
            onChange={(e) => setN({ ...n, until: e.target.value })}
          />
        </Field>
        <Field label="How often at most">
          <input
            type="number"
            min="0"
            placeholder="no limit"
            className={inputClass}
            value={n.maxUses}
            onChange={(e) => setN({ ...n, maxUses: e.target.value })}
          />
        </Field>
        <button type="submit" className="btn btn-primary" disabled={s.saving}>
          <Plus size={16} /> Add
        </button>
      </form>
      <Loaded from={s.from}>
        {() => (
          <>
            {!list.length && <Empty>There are no coupons.</Empty>}
            <ul className="space-y-2">
              {list.map((c) => (
                <li
                  key={c.code}
                  className={`${BOX} flex flex-wrap items-center gap-3 text-sm`}
                >
                  <span className="min-w-0 flex-1 basis-52">
                    <b className="text-gray-900 dark:text-white">{c.code}</b>,{" "}
                    {c.percent}% off
                    <span className={`block ${TEXT}`}>
                      Used {used(c.code)}
                      {c.maxUses ? ` of ${c.maxUses}` : ""} times
                      {c.until && `, until ${c.until}`}
                    </span>
                  </span>
                  <Switch
                    on={c.on}
                    disabled={s.saving}
                    label={c.on ? "On" : "Off"}
                    onChange={(on) =>
                      void put(
                        list.map((x) => (x.code === c.code ? { ...x, on } : x)),
                        `coupon ${c.code} ${on ? "on" : "off"}`,
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-outline"
                    aria-label={`Delete ${c.code}`}
                    disabled={s.saving}
                    onClick={() =>
                      void put(
                        list.filter((x) => x.code !== c.code),
                        `coupon ${c.code} deleted`,
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
    </Page>
  );
}

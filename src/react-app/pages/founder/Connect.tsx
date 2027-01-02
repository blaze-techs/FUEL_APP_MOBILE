/** Connecting the payment companies that take your money for the plans. */
import { useEffect, useRef, useState } from "react";
import { Ask, Field, inputClass } from "@/react-app/components/ui/Bits";
import type { Money, PayWay, PlatformSettings } from "@/react-app/lib/plans";
import { founder, useDo, when } from "./api";
import { BOX, HEAD, Switch, Tag, TEXT } from "./parts";

export type Provider = Exclude<PayWay, "manual">;
export interface KeyInfo {
  from: "console" | "server" | null;
  hint?: Record<string, string>;
  savedBy?: string;
  savedAt?: string;
  broken?: boolean;
}
export type ProviderInfo = {
  name: string;
  fields: Array<{
    key: string;
    label: string;
    open?: boolean;
    options?: string[];
    optional?: boolean;
  }>;
};
const ABOUT: Record<Provider, { text: string; where: string }> = {
  mpesa: {
    text: "A request comes on their phone, they enter their PIN, and the plan starts by itself.",
    where:
      "Safaricom gives these on developer.safaricom.co.ke, after your paybill or till has gone live there.",
  },
  card: {
    text: "Cards, and M-PESA on the page of Paystack.",
    where: "On Paystack under Settings, API Keys & Webhooks, in live mode.",
  },
  flutterwave: {
    text: "Cards, mobile money and bank, in many African countries.",
    where: "On Flutterwave under Settings, API keys, in live mode.",
  },
  stripe: {
    text: "Cards from all over the world. Stripe opens accounts in some countries only.",
    where: "On Stripe under Developers, API keys, in live mode.",
  },
  paypal: {
    text: "From a PayPal account or a card, in US dollars.",
    where:
      "On developer.paypal.com under Apps & Credentials, Live. Your PayPal account must be a business one.",
  },
};
const KIND: Record<string, string> = {
  paybill: "Paybill",
  buy_goods: "Till (Buy Goods)",
};

export function Connect({
  id,
  what,
  info,
  works,
  ways,
  setWays,
  reload,
  locked,
}: {
  id: Provider;
  what: ProviderInfo;
  info: KeyInfo;
  works: boolean;
  ways: PlatformSettings["ways"];
  setWays: (w: PlatformSettings["ways"]) => void;
  reload: () => Promise<void>;
  /** Something else on the page is not saved yet. */
  locked: boolean;
}) {
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState("");
  const { doing, run } = useDo(reload);
  const way = ways[id];
  const name = what.name.replace(/ \(.*/, "");
  return (
    <section className={`${BOX} space-y-3`} aria-label={what.name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={HEAD}>{what.name}</h3>
        {works ? (
          <Tag tone="good">Stations can use it</Tag>
        ) : info.from ? (
          <Tag tone="warn">Connected, not offered</Tag>
        ) : (
          <Tag>Not connected</Tag>
        )}
      </div>
      <p className={TEXT}>{ABOUT[id].text}</p>
      {info.broken && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          The saved keys do not open any more, because the lock of the server
          was changed. Enter them again.
        </p>
      )}
      {info.from && !form && (
        <>
          <p className={TEXT}>
            {info.from === "server"
              ? "The keys are in the settings of Vercel."
              : `Saved ${when(info.savedAt)} by ${info.savedBy}. ${what.fields
                  .filter((f) => info.hint?.[f.key])
                  .map(
                    (f) =>
                      `${f.label.replace(/ \(.*/, "")}: ${info.hint![f.key]}`,
                  )
                  .join(", ")}`}
          </p>
          <div className="flex flex-wrap items-start gap-6">
            <Switch
              on={way.on}
              onChange={(on) => setWays({ ...ways, [id]: { ...way, on } })}
              label="Offer it"
            />
            {"currency" in way && (
              <label className="flex items-center gap-2 text-sm">
                Money
                <select
                  className={`${inputClass} !w-40`}
                  value={way.currency}
                  onChange={(e) =>
                    setWays({
                      ...ways,
                      [id]: { ...way, currency: e.target.value as Money },
                    })
                  }
                >
                  <option value="KES">Shillings (KES)</option>
                  <option value="USD">Dollars (USD)</option>
                </select>
              </label>
            )}
          </div>
        </>
      )}
      {form && (
        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              "save",
              async () => {
                const r = await founder<{ said: string }>("keys-save", {
                  provider: id,
                  values: form,
                });
                setSaid(r.said);
                setForm(null);
              },
              `${name} is connected.`,
            );
          }}
        >
          <p className={TEXT}>{ABOUT[id].where}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {what.fields.map((f) => (
              <Field
                key={f.key}
                label={f.optional ? `${f.label}, if you have one` : f.label}
              >
                {f.options ? (
                  <select
                    className={inputClass}
                    value={form[f.key] || f.options[0]}
                    onChange={(e) =>
                      setForm({ ...form, [f.key]: e.target.value })
                    }
                  >
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {KIND[o] || o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={inputClass}
                    type={f.open ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    required={!f.optional}
                    value={form[f.key] || ""}
                    onChange={(e) =>
                      setForm({ ...form, [f.key]: e.target.value })
                    }
                  />
                )}
              </Field>
            ))}
          </div>
          <p className={TEXT}>
            {name} is asked whether the keys work before they are saved. They
            are locked on the server, and nobody can read them back, not even
            here.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!!doing}
            >
              {doing === "save" ? "Checking" : "Check and save"}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {said && (
        <p role="status" className={TEXT}>
          {said}
        </p>
      )}
      {!form && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`btn ${info.from ? "btn-outline" : "btn-primary"}`}
            disabled={locked}
            title={locked ? "Save the page first" : undefined}
            onClick={() => {
              setSaid("");
              setForm(
                Object.fromEntries(
                  what.fields
                    .filter((f) => f.options)
                    .map((f) => [f.key, f.options![0]]),
                ),
              );
            }}
          >
            {info.from ? "Change the keys" : "Connect"}
          </button>
          {info.from && (
            <button
              type="button"
              className="btn btn-outline"
              disabled={!!doing}
              onClick={() =>
                void run(
                  "check",
                  async () => {
                    const r = await founder<{ said: string }>("keys-check", {
                      provider: id,
                    });
                    setSaid(r.said);
                  },
                  "The keys work.",
                )
              }
            >
              Check the keys
            </button>
          )}
          {info.from === "console" && (
            <button
              type="button"
              className="btn btn-outline text-red-700 dark:text-red-300"
              disabled={locked || !!doing}
              onClick={() => setAsking(true)}
            >
              Disconnect
            </button>
          )}
        </div>
      )}
      {id === "mpesa" && info.from && !form && <TryMpesa />}
      {asking && (
        <Ask
          title={`Disconnect ${name}?`}
          yes="Disconnect"
          onNo={() => setAsking(false)}
          onYes={() => {
            setAsking(false);
            setSaid("");
            void run(
              "remove",
              () => founder("keys-remove", { provider: id }),
              "Disconnected.",
            );
          }}
        >
          The keys are deleted here, and stations cannot pay this way any more.
          Payments that were started and not finished cannot be looked up then.
        </Ask>
      )}
    </section>
  );
}

function TryMpesa() {
  const [phone, setPhone] = useState("");
  const [said, setSaid] = useState("");
  const { doing, run } = useDo();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setSaid("");
        void run(
          "try",
          async () => {
            const { checkout } = await founder<{ checkout: string }>(
              "mpesa-try",
              { phone },
            );
            setSaid("Enter your PIN on the phone.");
            for (let i = 0; i < 18 && alive.current; i++) {
              await new Promise((r) => setTimeout(r, 5000));
              const r = await founder<{ outcome: string; why: string }>(
                "mpesa-try-check",
                { checkout },
              );
              if (r.outcome === "paid")
                return setSaid("It works. KSh 1 came into your account.");
              if (r.outcome === "failed")
                return setSaid(`Not paid. Safaricom says: ${r.why}`);
            }
            setSaid("No answer yet. Look at your M-PESA messages.");
          },
          "Asked.",
        );
      }}
    >
      <Field label="Test it with KSh 1 from your phone" className="w-60">
        <input
          required
          type="tel"
          placeholder="07…"
          className={inputClass}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <button type="submit" className="btn btn-outline" disabled={!!doing}>
        {doing ? "Waiting" : "Ask for KSh 1"}
      </button>
      {said && (
        <p role="status" className={`basis-full ${TEXT}`}>
          {said}
        </p>
      )}
    </form>
  );
}

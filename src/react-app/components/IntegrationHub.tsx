/**
 * Integration Hub: the services, devices and other systems that the station is
 * connected to. Everything here is real: a test asks the service itself.
 *
 * Connectors that only kept a password and called themselves connected are
 * gone, and so are webhooks to addresses at KRA and EPRA that do not exist.
 */
import { useState } from "react";
import {
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  HardDrive,
  History,
  KeyRound,
  Link2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import DeviceTests from "@/react-app/components/DeviceTests";
import ForecourtHardware from "@/react-app/components/ForecourtHardware";
import HardwareFirmwareTracker from "@/react-app/components/HardwareFirmwareTracker";
import IntegrationsSettings from "@/react-app/components/IntegrationsSettings";
import SubTabBar from "@/react-app/components/SubTabBar";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { callIntegration } from "@/react-app/lib/integrations-client";
import {
  missingFor,
  NO_COMM_CONFIG,
  sendBy,
  type Channel,
  type CommConfig,
} from "@/react-app/lib/messaging";
import {
  getKopokopoConfig,
  getMpesaConfig,
  getPayheroConfig,
  navigateToTab,
} from "@/react-app/lib/mpesa-integration-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import {
  badAddress,
  deliver,
  DELIVERY_KEY,
  FOLLOWABLE,
  HOOKS_KEY,
  noteDelivery,
  readHooks,
  type Delivery,
  type Hook,
} from "@/react-app/lib/web-events";

type View =
  "payment-setup" | "connectors" | "hardware" | "webhooks" | "apikeys" | "logs";
const TABS = [
  { id: "payment-setup", label: "Payment Setup", icon: CreditCard },
  { id: "connectors", label: "Connectors", icon: Plug },
  { id: "hardware", label: "Hardware", icon: HardDrive },
  { id: "webhooks", label: "Webhooks", icon: Link2 },
  { id: "apikeys", label: "API Keys", icon: KeyRound },
  { id: "logs", label: "Logs", icon: History },
];
const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const text = "text-sm text-gray-700 dark:text-gray-200";
const h3 = "font-semibold text-gray-900 dark:text-white";

export default function IntegrationHub() {
  const [view, setView] = useState<View>("payment-setup");
  useSubTabDeepLink("integration", (v: string) => setView(v as View));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Integration Hub
        </h2>
        <p className={text}>
          Payments, messages, devices and other systems of this station.
        </p>
      </div>
      <SubTabBar
        host="integration"
        tabs={TABS}
        active={view}
        onChange={(v) => setView(v as View)}
      />
      {view === "payment-setup" && <Payments />}
      {view === "connectors" && <Connectors />}
      {view === "hardware" && (
        <div className="space-y-4">
          <DeviceTests />
          <p className={text}>
            The lists below are your own records of pumps, tank gauges and their
            certificates. A browser cannot control pumps: that needs the
            controller of the maker.
          </p>
          <ForecourtHardware />
          <HardwareFirmwareTracker />
        </div>
      )}
      {view === "webhooks" && <Webhooks />}
      {view === "apikeys" && <ApiKeys />}
      {view === "logs" && <Logs />}
    </div>
  );
}

interface Result {
  ok: boolean;
  text: string;
}
/** One service: its state, a real test, and where it is set up. */
function Service({
  name,
  about,
  missing,
  onTest,
  onSetup,
  setupLabel = "Set up",
  children,
}: {
  name: string;
  about: string;
  missing: string[];
  onTest?: () => Promise<Result>;
  onSetup?: () => void;
  setupLabel?: string;
  children?: React.ReactNode;
}) {
  const { currentStation } = useStations();
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<Result | null>(null);
  const test = async () => {
    setBusy(true);
    setR(null);
    const out = await onTest!().catch((e) => ({
      ok: false,
      text: (e as Error).message || "No answer",
    }));
    setR(out);
    setBusy(false);
    void noteDelivery(currentStation?.id, { kind: "test", name, ...out });
  };
  return (
    <li className={`${box} space-y-2 p-3`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <p className={h3}>{name}</p>
          <p className={text}>{about}</p>
          <p
            className={`text-sm font-medium ${missing.length ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}
          >
            {missing.length
              ? `Not ready: ${missing.join(", ")}`
              : "Filled in. Test it to be sure."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onTest && (
            <button
              type="button"
              className="btn btn-outline"
              aria-label={`Test ${name}`}
              disabled={busy || missing.length > 0}
              onClick={() => void test()}
            >
              {busy ? "Testing…" : "Test"}
            </button>
          )}
          {onSetup && (
            <button
              type="button"
              className="btn btn-outline"
              aria-label={`${setupLabel}: ${name}`}
              onClick={onSetup}
            >
              {setupLabel}
            </button>
          )}
        </div>
      </div>
      {children}
      {r && (
        <p
          role="status"
          className={`break-words text-sm ${r.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-300"}`}
        >
          {r.text}
        </p>
      )}
    </li>
  );
}

const need = (list: Array<[unknown, string]>) =>
  list.filter(([v]) => !String(v ?? "").trim()).map(([, n]) => n);

function Payments() {
  const { currentStation } = useStations();
  const id = currentStation?.id;
  const { data: m } = useCloudKV<any>("mpesa_config", id, {});
  const { data: k } = useCloudKV<any>("kopokopo_config", id, {});
  const { data: p } = useCloudKV<any>("payhero_config", id, {});
  const off = (c: any) => (c?.enabled === false ? ["it is switched off"] : []);
  return (
    <div className="space-y-4">
      <IntegrationsSettings />
      <section className="space-y-2">
        <h3 className={h3}>Does it work?</h3>
        <p className={text}>
          A test signs in at the service with your details. No money moves.
        </p>
        <ul className="space-y-2">
          <Service
            name="M-PESA (Daraja)"
            about="Payment requests to the customer's phone."
            missing={[
              ...need([
                [m?.consumerKey, "consumer key"],
                [m?.consumerSecret, "consumer secret"],
                [m?.passkey, "passkey"],
                [m?.shortcode, "till or paybill number"],
              ]),
              ...off(m),
            ]}
            onTest={async () => {
              const c = await getMpesaConfig(id);
              const r = await callIntegration("mpesa-connection-test", {
                creds: c,
              });
              return r.success
                ? {
                    ok: true,
                    text: `Safaricom accepted the key and secret (${c.environment === "production" ? "real payments" : "test system: no real payments yet"}). The passkey is only checked by a real payment request.`,
                  }
                : { ok: false, text: r.error || "Not accepted" };
            }}
          />
          <Service
            name="Kopo Kopo"
            about="Payments to your Kopo Kopo till."
            missing={[
              ...need([
                [k?.clientId, "client ID"],
                [k?.clientSecret, "client secret"],
              ]),
              ...off(k),
            ]}
            onTest={async () => {
              const r = await callIntegration("kopokopo-pull", {
                creds: await getKopokopoConfig(id),
              });
              return r.success
                ? {
                    ok: true,
                    text: "Kopo Kopo answered and gave your payments.",
                  }
                : { ok: false, text: r.error || "Not accepted" };
            }}
          />
          <Service
            name="PayHero"
            about="Payment requests through PayHero."
            missing={[
              ...need([
                [p?.apiUsername, "API username"],
                [p?.apiPassword, "API password"],
                [p?.channelId, "channel"],
              ]),
              ...off(p),
            ]}
            onTest={async () => {
              const r = await callIntegration("payhero-channels", {
                creds: await getPayheroConfig(id),
              });
              return r.success
                ? { ok: true, text: "PayHero accepted your details." }
                : { ok: false, text: r.error || "Not accepted" };
            }}
          />
        </ul>
      </section>
    </div>
  );
}

const PORTALS: Array<[string, string, string]> = [
  ["KRA iTax", "Returns, payments, certificates", "https://itax.kra.go.ke"],
  ["KRA eTIMS", "Tax invoices and devices", "https://etims.kra.go.ke"],
  ["EPRA", "Prices and licences", "https://www.epra.go.ke"],
  [
    "eCitizen",
    "Permits and government payments",
    "https://accounts.ecitizen.go.ke",
  ],
  ["M-PESA for business", "Your till and paybill", "https://org.ke.m-pesa.com"],
];

function Connectors() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const { data: saved } = useCloudKV<Partial<CommConfig>>(
    "comm_integration_config",
    currentStation?.id,
    {},
  );
  const comm: CommConfig = { ...NO_COMM_CONFIG, ...(saved || {}) };
  const [to, setTo] = useState({ sms: "", whatsapp: "", email: "" });
  const company = state.companyData as unknown as Record<string, string>;
  const pin = currentStation?.kraPin || company?.kraPin;
  const kenya = (currentStation?.country || "Kenya")
    .toLowerCase()
    .startsWith("ke");
  const channels: Array<[Channel, string, string]> = [
    ["sms", "SMS", "Reminders and messages by SMS."],
    ["whatsapp", "WhatsApp Business", "Messages through Meta's own service."],
    ["email", "Email", "Invoices, payslips and messages by email."],
  ];
  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {channels.map(([c, name, about]) => (
          <Service
            key={c}
            name={name}
            about={about}
            missing={missingFor(comm, c)}
            onSetup={() =>
              navigateToTab("communication", { subTab: "settings" })
            }
            onTest={async () => {
              if (!to[c].trim())
                return {
                  ok: false,
                  text:
                    c === "email"
                      ? "Write an email address for the test."
                      : "Write a phone number for the test.",
                };
              const r = await sendBy(comm, c, {
                to: to[c].trim(),
                subject: "Test from FuelPro",
                text: `Test from ${currentStation?.name || "the station"}. It works.`,
              });
              return r.ok
                ? { ok: true, text: `Accepted. Look at ${to[c]}.` }
                : { ok: false, text: r.error || "Not accepted" };
            }}
          >
            {!missingFor(comm, c).length && (
              <input
                className={`${inputClass} max-w-xs`}
                aria-label={`Send the ${name} test to`}
                placeholder={
                  c === "email"
                    ? "Email address for the test"
                    : "Phone number for the test"
                }
                value={to[c]}
                onChange={(e) => setTo({ ...to, [c]: e.target.value })}
              />
            )}
          </Service>
        ))}
        {kenya && (
          <Service
            name="KRA eTIMS"
            about="Sends each sale to KRA and prints the tax receipt."
            missing={need([
              [pin && pin !== "P000000000X" ? pin : "", "KRA PIN"],
              [company?.etimsBhfId, "branch ID"],
              [company?.etimsCmcKey, "communication key"],
            ])}
            onSetup={() => navigateToTab("pos", { subTab: "tax" })}
            onTest={async () => {
              const r = await callIntegration("kra-etims-init", {
                creds: {
                  tin: pin,
                  bhfId: company.etimsBhfId,
                  cmcKey: company.etimsCmcKey,
                  environment: company.etimsEnvironment || "sandbox",
                },
              });
              return r.success
                ? {
                    ok: true,
                    text: `KRA answered${r.taxpayer ? ` for ${r.taxpayer}` : ""} (${company.etimsEnvironment === "production" ? "real receipts" : "test system"}).`,
                  }
                : { ok: false, text: r.error || "Not accepted" };
            }}
          />
        )}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => navigateToTab("communication", { subTab: "calls" })}
        >
          Phone line
        </button>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => navigateToTab("webstudio", { subTab: "mini" })}
        >
          <Globe size={16} /> Station page
        </button>
      </div>
      {kenya && (
        <section className={box}>
          <h3 className={h3}>Websites you need often</h3>
          <p className={`${text} mb-2`}>
            These do not let other programs sign in for you, so they open in a
            new tab. Never save their passwords here.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {PORTALS.map(([name, about, url]) => (
              <li key={url}>
                <a
                  className="flex items-center gap-2 rounded-lg border border-gray-200 p-3 text-sm text-gray-900 dark:border-gray-600 dark:text-white"
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={16} className="shrink-0" />
                  <span>
                    <b>{name}</b>: {about}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const secretText = () =>
  `whs_${[...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
const copy = (s: string) =>
  navigator.clipboard
    .writeText(s)
    .then(() => toastSuccess("Copied."))
    .catch(() => toastError("It could not be copied."));

function Webhooks() {
  const { currentStation } = useStations();
  const id = currentStation?.id;
  const { data, setData } = useCloudKV<Hook[]>(HOOKS_KEY, id, []);
  const hooks = readHooks(data);
  const [form, setForm] = useState<Hook | null>(null);
  const [gone, setGone] = useState<Hook | null>(null);
  const [busy, setBusy] = useState("");
  const put = (h: Hook) =>
    setData((l) => {
      const now = readHooks(l);
      return now.some((x) => x.id === h.id)
        ? now.map((x) => (x.id === h.id ? h : x))
        : [...now, h];
    });
  return (
    <div className="space-y-3">
      <p className={text}>
        When something changes at the station, FuelPro tells your other system
        at its web address. It is signed with a secret, so that the other side
        can check that it is from you.
      </p>
      {form ? (
        <form
          className={`${box} space-y-3`}
          onSubmit={(e) => {
            e.preventDefault();
            const wrong = !form.name.trim()
              ? "Give it a name."
              : badAddress(form.url);
            if (wrong) return toastError(wrong);
            put({
              ...form,
              url: form.url.trim(),
              id: form.id || crypto.randomUUID(),
              created: form.created || new Date().toISOString(),
            });
            setForm(null);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <input
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Web address">
              <input
                className={inputClass}
                inputMode="url"
                placeholder="https://"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
              />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-200">
              Tell it about (none chosen means everything)
            </legend>
            <div className="flex flex-wrap gap-2">
              {FOLLOWABLE.map(([tab, name]) => (
                <label
                  key={tab}
                  className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:text-white"
                >
                  <input
                    type="checkbox"
                    checked={form.tabs.includes(tab)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tabs: e.target.checked
                          ? [...form.tabs, tab]
                          : form.tabs.filter((t) => t !== tab),
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save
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
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() =>
            setForm({
              id: "",
              name: "",
              url: "",
              secret: secretText(),
              tabs: [],
              active: true,
            })
          }
        >
          <Plus size={16} /> New webhook
        </button>
      )}
      {!hooks.length && !form && <Empty>There are no webhooks yet.</Empty>}
      <ul className="space-y-2">
        {hooks.map((h) => (
          <li key={h.id} className={`${box} flex flex-wrap gap-3 p-3`}>
            <input
              type="checkbox"
              className="mt-1 h-5 w-5"
              aria-label={`${h.name}: on`}
              checked={h.active}
              onChange={(e) => put({ ...h, active: e.target.checked })}
            />
            <div className="min-w-0 flex-1 basis-52">
              <p className={h3}>{h.name}</p>
              <p className="break-all text-sm text-gray-600 dark:text-gray-300">
                {h.url}
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {h.tabs.length
                  ? h.tabs
                      .map((t) => FOLLOWABLE.find(([x]) => x === t)?.[1] || t)
                      .join(", ")
                  : "Everything"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className="btn btn-outline"
                disabled={!!busy}
                onClick={async () => {
                  setBusy(h.id);
                  const ok = await deliver(
                    h,
                    {
                      event: "test",
                      station: currentStation?.name,
                      summary: "Test from FuelPro",
                      changes: [],
                    },
                    id,
                    "test",
                  );
                  setBusy("");
                  if (ok) toastSuccess("It answered.");
                  else
                    toastError(
                      "It did not accept the test. The reason is under Logs.",
                    );
                }}
              >
                {busy === h.id ? "Testing…" : "Test"}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => void copy(h.secret)}
              >
                <Copy size={16} /> Secret
              </button>
              <button
                type="button"
                className="btn btn-outline"
                aria-label={`Change ${h.name}`}
                onClick={() => setForm(h)}
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                className="btn btn-outline"
                aria-label={`Delete ${h.name}`}
                onClick={() => setGone(h)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </li>
        ))}
      </ul>
      <details className={box}>
        <summary className="cursor-pointer text-sm font-medium text-gray-900 dark:text-white">
          For the programmer of the other system
        </summary>
        <p className={`${text} mt-2`}>
          A POST with JSON arrives: <code>{"{ event, timestamp, data }"}</code>.{" "}
          <code>data.changes</code> lists what was added, changed or deleted.
          The header <code>X-FuelPro-Signature</code> is <code>sha256=</code>{" "}
          and the HMAC-SHA256 of the whole body with the secret. Answer with a
          status from 200 to 299 within ten seconds; otherwise it is tried twice
          more.
        </p>
      </details>
      {gone && (
        <Ask
          title={`Delete “${gone.name}”?`}
          yes="Delete"
          onNo={() => setGone(null)}
          onYes={() => {
            setData((l) => readHooks(l).filter((x) => x.id !== gone.id));
            setGone(null);
          }}
        >
          The other system is not told anything any more.
        </Ask>
      )}
    </div>
  );
}

interface ApiKey {
  id: string;
  name: string;
  /** The first letters, to recognize it by. */
  start: string;
  hash: string;
  parts: string[];
  on: boolean;
  created: string;
  expires?: string;
}
const API_PARTS: Array<[string, string]> = [
  ["prices", "Fuel prices"],
  ["sales", "Sales"],
  ["deliveries", "Fuel deliveries"],
  ["expenses", "Expenses"],
  ["credit", "Customer credit"],
  ["invoices", "Invoices"],
  ["customers", "Customers"],
  ["payments", "M-PESA payments"],
  ["suppliers", "Supplier orders"],
  ["maintenance", "Maintenance"],
];
/** `fpk_<station>_<random>`; the server reads the station out of it. */
export async function makeKey(
  stationId: string,
): Promise<{ key: string; hash: string }> {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let word = "";
  while (word.length < 32)
    for (const b of crypto.getRandomValues(new Uint8Array(48)))
      // Above the last whole round some letters would come up more often.
      if (b < 256 - (256 % letters.length) && word.length < 32)
        word += letters[b % letters.length];
  const key = `fpk_${stationId.replace(/-/g, "").toLowerCase()}_${word}`;
  const d = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return {
    key,
    hash: [...new Uint8Array(d)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(""),
  };
}

function ApiKeys() {
  const { currentStation } = useStations();
  const id = currentStation?.id;
  const { data, setData } = useCloudKV<ApiKey[]>("integration_apikeys", id, []);
  const keys = (Array.isArray(data) ? data : []).filter((k) => k?.hash);
  const [form, setForm] = useState<{
    name: string;
    parts: string[];
    days: number;
  } | null>(null);
  const [fresh, setFresh] = useState<{ key: string; name: string } | null>(
    null,
  );
  const [gone, setGone] = useState<ApiKey | null>(null);
  const [answer, setAnswer] = useState("");
  const address = `${location.hostname.match(/pages\.dev$|vercel\.app$/) ? location.origin : "https://fuel-app-mobile.pages.dev"}/api/integrations?action=api-read`;
  const make = async () => {
    if (!form || !id) return;
    if (!form.name.trim()) return toastError("Give the key a name.");
    if (!form.parts.length)
      return toastError("Choose at least one thing that it may read.");
    if (!/^[0-9a-f-]{36}$/i.test(id))
      return toastError("This station is not saved online yet.");
    const { key, hash } = await makeKey(id);
    setData((l) => [
      ...(Array.isArray(l) ? l : []),
      {
        id: crypto.randomUUID(),
        name: form.name.trim(),
        start: `…${key.slice(-4)}`,
        hash,
        parts: form.parts,
        on: true,
        created: new Date().toISOString(),
        ...(form.days && {
          expires: new Date(Date.now() + form.days * 864e5).toISOString(),
        }),
      },
    ]);
    setFresh({ key, name: form.name.trim() });
    setAnswer("");
    setForm(null);
  };
  return (
    <div className="space-y-3">
      <p className={text}>
        With a key, another program, for example a spreadsheet or your
        accountant's system, can read figures of this station. It cannot change
        anything.
      </p>
      {fresh && (
        <div className={`${box} space-y-2`} role="status">
          <p className={h3}>The key for {fresh.name}</p>
          <p className={text}>
            Copy it now. It is shown only once; only its fingerprint is saved.
          </p>
          <code className="block break-all rounded-lg bg-gray-50 p-3 text-sm text-gray-900 dark:bg-gray-900 dark:text-white">
            {fresh.key}
          </code>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void copy(fresh.key)}
            >
              <Copy size={16} /> Copy
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={async () => {
                setAnswer("Testing…");
                const r = await fetch(address, {
                  headers: { Authorization: `Bearer ${fresh.key}` },
                })
                  .then((x) => x.json())
                  .catch(() => ({ error: "There was no answer." }));
                setAnswer(
                  r.success
                    ? `It works: ${Object.keys(r.data || {}).length} lists came back.`
                    : r.error || "It was refused.",
                );
              }}
            >
              Test
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setFresh(null)}
            >
              I have copied it
            </button>
          </div>
          {answer && <p className={text}>{answer}</p>}
        </div>
      )}
      {form ? (
        <form
          className={`${box} space-y-3`}
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What is it for">
              <input
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Runs out">
              <select
                className={inputClass}
                value={form.days}
                onChange={(e) =>
                  setForm({ ...form, days: Number(e.target.value) })
                }
              >
                <option value={30}>After 30 days</option>
                <option value={90}>After 90 days</option>
                <option value={365}>After a year</option>
                <option value={0}>Never</option>
              </select>
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-200">
              It may read
            </legend>
            <div className="flex flex-wrap gap-2">
              {API_PARTS.map(([p, name]) => (
                <label
                  key={p}
                  className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:text-white"
                >
                  <input
                    type="checkbox"
                    checked={form.parts.includes(p)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        parts: e.target.checked
                          ? [...form.parts, p]
                          : form.parts.filter((x) => x !== p),
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Make the key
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
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setForm({ name: "", parts: ["prices"], days: 365 })}
        >
          <Plus size={16} /> New key
        </button>
      )}
      {!keys.length && !form && <Empty>There are no keys yet.</Empty>}
      <ul className="space-y-2">
        {keys.map((k) => {
          const out = !!k.expires && new Date(k.expires).getTime() < Date.now();
          return (
            <li key={k.id} className={`${box} flex flex-wrap gap-3 p-3`}>
              <input
                type="checkbox"
                className="mt-1 h-5 w-5"
                aria-label={`${k.name}: on`}
                checked={k.on}
                onChange={(e) =>
                  setData((l) =>
                    l.map((x) =>
                      x.id === k.id ? { ...x, on: e.target.checked } : x,
                    ),
                  )
                }
              />
              <div className="min-w-0 flex-1 basis-52">
                <p className={h3}>
                  {k.name} <span className="font-normal">({k.start})</span>
                </p>
                <p className={text}>
                  {k.parts
                    .map((p) => API_PARTS.find(([x]) => x === p)?.[1] || p)
                    .join(", ")}
                </p>
                <p
                  className={`text-xs ${out ? "text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-300"}`}
                >
                  {k.expires
                    ? `${out ? "Ran out" : "Runs out"} on ${new Date(k.expires).toLocaleDateString()}`
                    : "Does not run out"}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-outline"
                aria-label={`Delete ${k.name}`}
                onClick={() => setGone(k)}
              >
                <Trash2 size={16} />
              </button>
            </li>
          );
        })}
      </ul>
      <details className={box}>
        <summary className="cursor-pointer text-sm font-medium text-gray-900 dark:text-white">
          How a program uses the key
        </summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-gray-50 p-3 text-xs text-gray-900 dark:bg-gray-900 dark:text-white">
          {`curl -H "Authorization: Bearer YOUR_KEY" \\\n  "${address}"`}
        </pre>
      </details>
      {gone && (
        <Ask
          title={`Delete the key “${gone.name}”?`}
          yes="Delete"
          onNo={() => setGone(null)}
          onYes={() => {
            setData((l) => l.filter((x) => x.id !== gone.id));
            setGone(null);
          }}
        >
          The program that uses it stops getting figures at once.
        </Ask>
      )}
    </div>
  );
}

function Logs() {
  const { currentStation } = useStations();
  const id = currentStation?.id;
  const { data, setData } = useCloudKV<Delivery[]>(DELIVERY_KEY, id, []);
  const { data: hooksRaw } = useCloudKV<unknown[]>(HOOKS_KEY, id, []);
  const hooks = readHooks(hooksRaw);
  const [only, setOnly] = useState("all");
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState(false);
  const list = (Array.isArray(data) ? data : []).filter(
    (d) => only === "all" || (only === "failed" ? !d.ok : d.kind === only),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select
          className={`${inputClass} w-auto`}
          aria-label="Show"
          value={only}
          onChange={(e) => setOnly(e.target.value)}
        >
          <option value="all">Everything</option>
          <option value="failed">What did not work</option>
          <option value="webhook">Webhooks</option>
          <option value="rule">From rules</option>
          <option value="test">Tests</option>
        </select>
        {!!data?.length && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setAsk(true)}
          >
            <Trash2 size={16} /> Empty the list
          </button>
        )}
      </div>
      {!list.length && (
        <Empty>Nothing was sent to other systems and nothing tested yet.</Empty>
      )}
      <ul className="space-y-2">
        {list.map((d) => {
          const hook = hooks.find((h) => h.id === d.hookId);
          return (
            <li
              key={d.id}
              className={`${box} flex flex-wrap items-center gap-3 p-3 text-sm`}
            >
              <div className="min-w-0 flex-1 basis-52">
                <p
                  className={`font-medium ${d.ok ? "text-gray-900 dark:text-white" : "text-red-700 dark:text-red-300"}`}
                >
                  {d.name}: {d.ok ? "worked" : "did not work"}
                </p>
                <p className="break-words text-gray-700 dark:text-gray-200">
                  {d.text}
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  {new Date(d.at).toLocaleString()}
                </p>
              </div>
              {!d.ok && d.payload && hook && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={async () => {
                    setBusy(d.id);
                    const ok = await deliver(hook, d.payload!, id, d.kind, []);
                    setBusy("");
                    if (ok) toastSuccess("It was accepted this time.");
                    else toastError("It was not accepted.");
                  }}
                >
                  <RefreshCw size={16} />
                  {busy === d.id ? "Sending…" : "Send again"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {ask && (
        <Ask
          title="Empty this list?"
          yes="Empty it"
          onNo={() => setAsk(false)}
          onYes={() => {
            setData([]);
            setAsk(false);
          }}
        >
          What did not arrive can then not be sent again from here.
        </Ask>
      )}
    </div>
  );
}

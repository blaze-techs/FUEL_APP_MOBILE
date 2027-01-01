/**
 * Settings. Every choice here changes something: the old screen had about
 * forty switches that were saved and never read.
 */
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Building,
  Eye,
  EyeOff,
  FileText,
  Info,
  Landmark,
  LayoutGrid,
  Mail,
  Palette,
  Phone,
  RotateCcw,
  Shield,
} from "lucide-react";
import GeneralSettingsDocumentsTab from "@/react-app/components/GeneralSettingsDocumentsTab";
import SearchableCountryDropdown from "@/react-app/components/SearchableCountryDropdown";
import SubTabBar from "@/react-app/components/SubTabBar";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import PictureField from "@/react-app/components/ui/PictureField";
import { getVATRate } from "@/react-app/config/pricing";
import {
  FUELPRO_SUPPORT_EMAIL,
  FUELPRO_SUPPORT_PHONE,
  mailtoHref,
  telHref,
} from "@/react-app/config/support-contact";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel, type CompanyData } from "@/react-app/context/FuelContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useStations } from "@/react-app/context/StationContext";
import { useTheme } from "@/react-app/context/ThemeContext";
import {
  FRAME_MODES,
  useZoom,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  zoomLabel,
} from "@/react-app/context/ZoomContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { IDLE_KEY, idleMinutes } from "@/react-app/hooks/useIdleSignOut";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import {
  ALERT_KEY,
  ALERT_KINDS,
  type AlertPrefs,
  wantsAlert,
} from "@/react-app/lib/alert-prefs";
import { triggerSoftReload } from "@/react-app/lib/app-reloader";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { isAccountPassword, weakPassword } from "@/react-app/lib/data-lock";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { useUserPrefs } from "@/react-app/lib/user-preferences";
import {
  getAllCurrencies,
  getCountryByCode,
} from "@/react-app/lib/world-country-utils";
import { getSupabaseClient } from "@/supabase/client";
import NamesPage from "@/react-app/components/NamesPage";
import { SpellCheck } from "lucide-react";

type View =
  | "company"
  | "finance"
  | "documents"
  | "names"
  | "alerts"
  | "security"
  | "appearance"
  | "tabs"
  | "about";
const TABS = [
  { id: "company", label: "Business", icon: Building },
  { id: "finance", label: "Country and tax", icon: Landmark },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "names", label: "Names and spelling", icon: SpellCheck },
  { id: "alerts", label: "Alerts", icon: Bell },
  { id: "security", label: "Security", icon: Shield },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "tabs", label: "Tabs", icon: LayoutGrid },
  { id: "about", label: "About and help", icon: Info },
];
/** Names that older links use. */
const OLD: Record<string, View> = {
  general: "company",
  docs: "documents",
  notifications: "alerts",
  notify: "alerts",
  features: "tabs",
  modules: "tabs",
  system: "about",
  deployment: "about",
};
/** Settings that live where they are used. */
const ELSEWHERE: Record<string, [string, string]> = {
  domain: ["webstudio", "mini"],
  roles: ["team", "roles"],
  integrations: ["integration", "connectors"],
  api: ["integration", "apikeys"],
  automation: ["automation", "rules"],
};
const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const text = "text-sm text-gray-700 dark:text-gray-200";
const h3 = "mb-2 font-semibold text-gray-900 dark:text-white";

export default function GeneralSettings() {
  const { canDo } = usePermissions();
  const [view, setView] = useState<View>("company");
  useSubTabDeepLink("settings", (v: string) => {
    const other = ELSEWHERE[v];
    if (other) navigateToTab(other[0], { subTab: other[1] });
    else setView((OLD[v] || v) as View);
  });
  // What belongs to the person and not to the station is open to everybody.
  const may = canDo("manage", "settings") || canDo("view", "settings");
  const locked = (
    <Empty>Only the owner or a manager can change this. Ask one of them.</Empty>
  );
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Settings
        </h2>
        <p className={text}>
          Your business, this device and your account. Changes are saved for all
          your devices.
        </p>
      </div>
      <SubTabBar
        host="settings"
        tabs={TABS}
        active={view}
        onChange={(v) => setView(v as View)}
      />
      {view === "company" && (may ? <Company /> : locked)}
      {view === "finance" && (may ? <Country /> : locked)}
      {view === "documents" && (may ? <GeneralSettingsDocumentsTab /> : locked)}
      {view === "names" && (may ? <NamesPage /> : locked)}
      {view === "alerts" && <Alerts />}
      {view === "security" && <Security />}
      {view === "appearance" && <Appearance />}
      {view === "tabs" && (may ? <Tabs /> : locked)}
      {view === "about" && <About />}
    </div>
  );
}

/** Saves the details that invoices, receipts and reports print. */
function useCompany() {
  const { state, dispatch } = useFuel();
  const { currentStation, updateStation } = useStations();
  return {
    company: state.companyData,
    station: currentStation,
    save: (
      c: Partial<CompanyData>,
      s?: Parameters<typeof updateStation>[1],
    ) => {
      dispatch({
        type: "SET_COMPANY_DATA",
        payload: { ...state.companyData, ...c },
      });
      if (s && currentStation) updateStation(currentStation.id, s);
    },
  };
}

const COMPANY: Array<
  [string, Array<[keyof CompanyData, string, string?, string?]>]
> = [
  [
    "Business",
    [
      ["name", "Name"],
      ["contacts", "Phone", "tel"],
      ["email", "Email", "email"],
      ["poBox", "Postal address"],
    ],
  ],
  [
    "Where you are",
    [
      ["physicalAddress", "Street or plot"],
      ["town", "Town"],
      ["county", "County"],
    ],
  ],
  [
    "Tax numbers",
    [
      ["kraPin", "KRA PIN", undefined, "Or the tax number of your country"],
      ["registrationNo", "Company number"],
      ["vatRegNo", "VAT number"],
      ["etrSerialNo", "ETR serial number"],
      ["cuSerialNo", "Control unit number"],
    ],
  ],
  [
    "Bank",
    [
      ["bankName", "Bank"],
      ["branchName", "Branch"],
      ["accountHolder", "Name of the account"],
      ["accountNumber", "Account number"],
    ],
  ],
];

/** What is wrong with the details, or nothing. */
export function wrongCompany(
  c: Partial<CompanyData>,
  kenya: boolean,
): string | null {
  if (!c.name?.trim()) return "Write the name of the business.";
  if (c.email?.trim() && !/^\S+@\S+\.\S+$/.test(c.email.trim()))
    return "The email address is not complete.";
  if (kenya && c.kraPin?.trim() && !/^[AP]\d{9}[A-Z]$/i.test(c.kraPin.trim()))
    return "A KRA PIN is a letter (A or P), nine digits and a letter.";
  return null;
}

function Company() {
  const { company, station, save } = useCompany();
  const [form, setForm] = useState<CompanyData>(company);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    // Another device saved: show it, but not over what is being typed.
    if (!dirty)
      setForm({
        ...company,
        name: company.name || station?.name || "",
        contacts: company.contacts || station?.phone || "",
        email: company.email || station?.email || "",
        physicalAddress: company.physicalAddress || station?.location || "",
      });
  }, [company, station, dirty]);
  const set = (k: keyof CompanyData, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  };
  const kenya = (company.country || station?.country || "KE") === "KE";
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const wrong = wrongCompany(form, kenya);
        if (wrong) return toastError(wrong);
        const clean = Object.fromEntries(
          Object.entries(form).map(([k, v]) => [
            k,
            typeof v === "string" ? v.trim() : v,
          ]),
        ) as unknown as CompanyData;
        clean.kraPin = (clean.kraPin || "").toUpperCase();
        save(clean, {
          name: clean.name,
          phone: clean.contacts,
          email: clean.email,
          kraPin: clean.kraPin,
          logo: clean.logo,
        });
        setDirty(false);
        toastSuccess("Saved. New documents show it from now on.");
      }}
    >
      <section className={box}>
        <PictureField
          label="Logo"
          value={form.logo || ""}
          onChange={(v) => set("logo", v)}
        />
      </section>
      {COMPANY.map(([title, fields]) => (
        <section key={title} className={box}>
          <h3 className={h3}>{title}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([k, label, type, hint]) => (
              <Field key={k} label={label} hint={hint}>
                <input
                  className={inputClass}
                  type={type || "text"}
                  value={String(form[k] ?? "")}
                  onChange={(e) => set(k, e.target.value)}
                />
              </Field>
            ))}
          </div>
        </section>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={!dirty}>
          Save
        </button>
        {dirty && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setDirty(false)}
          >
            Undo
          </button>
        )}
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => navigateToTab("webstudio", { subTab: "mini" })}
        >
          Opening hours and web page
        </button>
      </div>
    </form>
  );
}

function Country() {
  const { company, station, save } = useCompany();
  const country = (station?.country || company.country || "KE").toUpperCase();
  const currency =
    company.companyCurrency ||
    station?.currency ||
    getCountryByCode(country)?.currency ||
    "KES";
  const [ask, setAsk] = useState<string | null>(null);
  const [rate, setRate] = useState(
    String(station?.taxRate || getVATRate(country)),
  );
  useEffect(
    () => setRate(String(station?.taxRate || getVATRate(country))),
    [station?.taxRate, country],
  );
  const currencies = useMemo(
    () => [...new Set([currency, ...getAllCurrencies()])].sort(),
    [currency],
  );
  const zones = useMemo(() => {
    const all =
      (
        Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
      ).supportedValuesOf?.("timeZone") || [];
    const mine =
      station?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    return [...new Set([mine, ...all])];
  }, [station?.timezone]);
  const setCurrency = (code: string) =>
    save(
      { companyCurrency: code, currency: getCurrencySymbol(code) },
      { currency: code, currencySymbol: getCurrencySymbol(code) },
    );
  const next = ask ? getCountryByCode(ask) : undefined;
  return (
    <section className={`${box} grid gap-3 sm:grid-cols-2`}>
      <div>
        <SearchableCountryDropdown
          label="Country"
          value={country}
          onChange={(c) => c && c !== country && setAsk(c)}
        />
        <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
          Decides the tax rules, permits and payment services that you see.
        </p>
      </div>
      <Field label="Currency" hint={`Shown as ${getCurrencySymbol(currency)}`}>
        <select
          className={inputClass}
          value={currency}
          onChange={(e) => {
            setCurrency(e.target.value);
            toastSuccess("The currency was changed.");
          }}
        >
          {currencies.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Field
        label="VAT rate (%)"
        hint={`The usual rate in your country is ${getVATRate(country)}%.`}
      >
        <input
          className={inputClass}
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          onBlur={() => {
            const n = Number(rate.replace(",", "."));
            if (!Number.isFinite(n) || n < 0 || n > 60 || !rate.trim()) {
              toastError("Write a rate from 0 to 60.");
              return setRate(String(station?.taxRate || getVATRate(country)));
            }
            if (n !== station?.taxRate) {
              save({}, { taxRate: n });
              toastSuccess("The VAT rate was saved.");
            }
          }}
        />
      </Field>
      <Field label="Time zone">
        <select
          className={inputClass}
          value={zones[0]}
          onChange={(e) => {
            save({}, { timezone: e.target.value });
            toastSuccess("The time zone was saved.");
          }}
        >
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </Field>
      {ask && (
        <Ask
          title={`Change the country to ${next?.name || ask}?`}
          yes="Change it"
          onNo={() => setAsk(null)}
          onYes={() => {
            const code = next?.currency || currency;
            save(
              {
                country: ask,
                companyCurrency: code,
                currency: getCurrencySymbol(code),
              },
              {
                country: ask,
                currency: code,
                currencySymbol: getCurrencySymbol(code),
                taxRate: getVATRate(ask),
              },
            );
            setAsk(null);
            toastSuccess("The country was changed.");
          }}
        >
          The currency becomes {next?.currency || currency} and the VAT rate{" "}
          {getVATRate(ask)}%. Amounts that are saved are not converted.
        </Ask>
      )}
    </section>
  );
}

function Alerts() {
  const { currentStation } = useStations();
  const { data, setData } = useCloudKV<AlertPrefs>(
    ALERT_KEY,
    currentStation?.id,
    {},
  );
  const has = typeof Notification !== "undefined";
  const [may, setMay] = useState(has ? Notification.permission : "none");
  return (
    <div className="space-y-4">
      <section className={box}>
        <h3 className={h3}>What the bell shows</h3>
        <ul className="space-y-2">
          {ALERT_KINDS.map(([id, label]) => (
            <li key={id}>
              <label className="flex items-center gap-3 text-sm text-gray-900 dark:text-white">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={wantsAlert(data, id)}
                  onChange={(e) =>
                    setData((d) => ({
                      ...(d || {}),
                      off: e.target.checked
                        ? (d?.off || []).filter((x) => x !== id)
                        : [...new Set([...(d?.off || []), id])],
                    }))
                  }
                />
                {label}
              </label>
            </li>
          ))}
        </ul>
      </section>
      <section className={`${box} space-y-3`}>
        <h3 className={h3}>Messages and notes</h3>
        <p className={text}>
          Get the open alerts every evening, or a message when something
          changes, with a rule in the Automation Engine.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => navigateToTab("automation", { subTab: "rules" })}
          >
            Open the rules
          </button>
          {has && (
            <button
              type="button"
              className="btn btn-outline"
              disabled={may !== "default"}
              onClick={async () =>
                setMay(await Notification.requestPermission())
              }
            >
              {may === "granted"
                ? "Notes on this device are allowed"
                : may === "denied"
                  ? "Notes are blocked in the browser"
                  : "Allow notes on this device"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function Security() {
  const { user, logout } = useAuth();
  const google = user?.authMethod === "google";
  const [now, setNow] = useState("");
  const [word, setWord] = useState("");
  const [again, setAgain] = useState("");
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  const [idle, setIdle] = useState(idleMinutes());
  const change = async () => {
    setWrong("");
    const weak = weakPassword(word, again);
    if (weak) return setWrong(weak);
    if (word === now) return setWrong("The new password is the old one.");
    setBusy(true);
    try {
      if (!(await isAccountPassword(user?.email || "", now)))
        return setWrong("The password you use now is not right.");
      const { error } = await getSupabaseClient().auth.updateUser({
        password: word,
      });
      if (error) return setWrong(error.message);
      setNow("");
      setWord("");
      setAgain("");
      toastSuccess("Your password was changed.");
    } catch {
      setWrong("It could not be changed. Check your connection.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <section className={`${box} space-y-3`}>
        <h3 className={h3}>Your account</h3>
        <p className={`${text} break-all`}>
          {user?.email}
          {google && " (signed in with Google)"}
        </p>
        {google ? (
          <p className={text}>
            You have no password here. Change it, and switch on two-step
            sign-in, in your Google account.
          </p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void change();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ["Password you use now", now, setNow, "current-password"],
                  ["New password", word, setWord, "new-password"],
                  ["New password again", again, setAgain, "new-password"],
                ] as const
              ).map(([label, v, set, auto]) => (
                <Field key={label} label={label}>
                  <input
                    className={inputClass}
                    type="password"
                    autoComplete={auto}
                    value={v}
                    onChange={(e) => set(e.target.value)}
                  />
                </Field>
              ))}
            </div>
            {wrong && (
              <p
                role="alert"
                className="text-sm text-red-700 dark:text-red-300"
              >
                {wrong}
              </p>
            )}
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !now || !word}
            >
              {busy ? "One moment…" : "Change my password"}
            </button>
          </form>
        )}
      </section>
      <section className={`${box} space-y-3`}>
        <h3 className={h3}>Who stays signed in</h3>
        <Field
          label="Sign out on this device after"
          className="max-w-xs"
          hint="For a computer that several people use. It waits while changes still have to be sent."
        >
          <select
            className={inputClass}
            value={idle}
            onChange={(e) => {
              const n = Number(e.target.value);
              setIdle(n);
              try {
                localStorage.setItem(IDLE_KEY, String(n));
              } catch {
                toastError("This browser does not keep the choice.");
              }
            }}
          >
            {[...new Set([0, 5, 15, 30, 60, 240, idle])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n ? `${n} minutes without use` : "Never"}
                </option>
              ))}
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            onClick={async () => {
              const { error } = await getSupabaseClient().auth.signOut({
                scope: "others",
              });
              if (error) toastError("It did not work. Try again.");
              else
                toastSuccess(
                  "All other devices are signed out, within an hour at most.",
                );
            }}
          >
            Sign out all other devices
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => logout()}
          >
            Sign out here
          </button>
        </div>
      </section>
      <section className={`${box} space-y-2`}>
        <h3 className={h3}>Station</h3>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("data", { subTab: "password" })}
          >
            Password for backups and other parts
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("team", { subTab: "access" })}
          >
            Who has access
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("audit")}
          >
            What was changed, and by whom
          </button>
        </div>
      </section>
    </div>
  );
}

function Appearance() {
  const { theme, setTheme, reducedMotion, setReducedMotion } = useTheme();
  const { zoom, setZoom, resetZoom, frame, setFrame } = useZoom();
  return (
    <section className={`${box} grid gap-4 sm:grid-cols-2`}>
      <Field label="Light or dark">
        <select
          className={inputClass}
          value={theme}
          onChange={(e) => setTheme(e.target.value as typeof theme)}
        >
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="system">Like this device</option>
        </select>
      </Field>
      <Field label={`Size of everything: ${zoomLabel(zoom)}`}>
        <input
          type="range"
          className="w-full"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={ZOOM_STEP}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
        />
      </Field>
      <Field label="Width on a large screen">
        <select
          className={inputClass}
          value={frame}
          onChange={(e) => setFrame(e.target.value as typeof frame)}
        >
          {FRAME_MODES.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}: {f.hint}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex items-end">
        <button type="button" className="btn btn-outline" onClick={resetZoom}>
          <RotateCcw size={16} /> Usual size
        </button>
      </div>
      <label className="flex items-center gap-3 text-sm text-gray-900 sm:col-span-2 dark:text-white">
        <input
          type="checkbox"
          className="h-5 w-5"
          checked={reducedMotion}
          onChange={(e) => setReducedMotion(e.target.checked)}
        />
        Less movement on the screen
      </label>
    </section>
  );
}

function Tabs() {
  const { state, dispatch } = useFuel();
  const { prefs, update } = useUserPrefs();
  const [q, setQ] = useState("");
  const all = useMemo(
    () =>
      [...(state.tabConfigurations || [])].sort((a, b) => a.order - b.order),
    [state.tabConfigurations],
  );
  const put = (next: typeof all) =>
    dispatch({ type: "SET_TAB_CONFIGURATIONS", payload: next });
  const list = all.filter((t) =>
    `${t.label} ${t.description}`
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  const move = (i: number, by: number) => {
    const next = [...all];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    put(next.map((t, n) => ({ ...t, order: n + 1 })));
  };
  /** Without these nobody could get back here. */
  const fixed = (id: string) => id === "dashboard" || id === "settings";
  return (
    <div className="space-y-4">
      <section className={`${box} grid gap-3 sm:grid-cols-2`}>
        <Field label="Open first after signing in">
          <select
            className={inputClass}
            value={prefs.defaultTab}
            disabled={prefs.rememberLastTab}
            onChange={(e) => void update({ defaultTab: e.target.value })}
          >
            {all
              .filter((t) => t.visible)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
          </select>
        </Field>
        <label className="flex items-center gap-3 self-end pb-2 text-sm text-gray-900 dark:text-white">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={prefs.rememberLastTab}
            onChange={(e) => void update({ rememberLastTab: e.target.checked })}
          />
          Go on where I was last time
        </label>
      </section>
      <div className="flex flex-wrap gap-2">
        <input
          className={`${inputClass} flex-1 basis-52`}
          type="search"
          aria-label="Look for a tab"
          placeholder="Look for a tab"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-outline"
          disabled={all.every((t) => t.visible)}
          onClick={() => put(all.map((t) => ({ ...t, visible: true })))}
        >
          <Eye size={16} /> Show all
        </button>
      </div>
      <ul className="space-y-2">
        {list.map((t) => {
          const i = all.indexOf(t);
          return (
            <li
              key={t.id}
              className={`${box} flex flex-wrap items-center gap-2 p-3`}
            >
              <input
                key={t.label}
                className={`${inputClass} flex-1 basis-44`}
                aria-label={`Name of ${t.originalLabel}`}
                defaultValue={t.label}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onBlur={(e) => {
                  const label = e.target.value.trim() || t.originalLabel;
                  if (label !== t.label)
                    put(all.map((x) => (x.id === t.id ? { ...x, label } : x)));
                  else e.target.value = t.label;
                }}
              />
              <div className="flex gap-1">
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Move ${t.label} up`}
                  disabled={!i || !!q}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Move ${t.label} down`}
                  disabled={i === all.length - 1 || !!q}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-pressed={t.visible}
                  aria-label={`${t.visible ? "Hide" : "Show"} ${t.label}`}
                  disabled={fixed(t.id)}
                  onClick={() =>
                    put(
                      all.map((x) =>
                        x.id === t.id ? { ...x, visible: !x.visible } : x,
                      ),
                    )
                  }
                >
                  {t.visible ? <Eye size={16} /> : <EyeOff size={16} />}
                  {t.visible ? "Shown" : "Hidden"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-gray-600 dark:text-gray-300">
        Hiding a tab only tidies the menu. What staff may open is decided in
        Team Manager, Roles.
      </p>
    </div>
  );
}

function About() {
  const [v, setV] = useState<{ mine: string; online: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const built = (window as unknown as { __BUILD_VERSION__?: string })
    .__BUILD_VERSION__;
  const mine = built && !built.startsWith("__") ? built.slice(0, 8) : "";
  const check = async () => {
    setBusy(true);
    try {
      const j = await fetch(`/version.json?t=${Date.now()}`, {
        cache: "no-store",
      }).then((r) => r.json());
      setV({ mine, online: String(j.version || "").slice(0, 8) });
    } catch {
      toastError("The newest version could not be asked for.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <section className={`${box} space-y-3`}>
        <h3 className={h3}>Version</h3>
        <p className={text} role="status">
          {v
            ? v.mine && v.mine !== v.online
              ? `There is a newer version (${v.online}). Yours is ${v.mine}.`
              : `You have the newest version (${v.online}).`
            : mine
              ? `This is version ${mine}.`
              : "Look whether you have the newest version."}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy}
            onClick={() => void check()}
          >
            {busy ? "Looking…" : "Look for a newer version"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => triggerSoftReload(100)}
          >
            Load the app again
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("data", { subTab: "device" })}
          >
            Connection and waiting changes
          </button>
        </div>
      </section>
      <section className={`${box} space-y-2`}>
        <h3 className={h3}>Help</h3>
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-outline" href={mailtoHref("Help with FuelPro")}>
            <Mail size={16} /> {FUELPRO_SUPPORT_EMAIL}
          </a>
          <a className="btn btn-outline" href={telHref()}>
            <Phone size={16} /> {FUELPRO_SUPPORT_PHONE}
          </a>
        </div>
      </section>
    </div>
  );
}

/**
 * The Founder Console. Each page reads and changes the real thing through
 * /api/founder, which checks on the server who is asking.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  Activity,
  AlertTriangle,
  Building2,
  CreditCard,
  Database,
  History,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MonitorSmartphone,
  Receipt,
  ShieldCheck,
  Smartphone,
  Tag,
  ToggleRight,
  Users,
  Wallet,
  X,
  ArrowLeft,
} from "lucide-react";
import { inputClass } from "@/react-app/components/ui/Bits";
import {
  requestPasswordReset,
  signInFounder,
} from "@/react-app/lib/founder-auth";
import { checkCode } from "@/react-app/lib/second-step";
import { getSupabaseClient } from "@/supabase/client";
import { founder, FounderError, onCodeNeeded } from "./founder/api";
import { Notices, PagesOnOff } from "./founder/App";
import Guard from "./founder/Guard";
import { Payments, TillPayments } from "./founder/Money";
import Overview from "./founder/Overview";
import People from "./founder/People";
import { Coupons, Plans, Ways } from "./founder/Plans";
import { Founders, Traces } from "./founder/Safety";
import Stations from "./founder/Stations";
import { Data, Errors, Health } from "./founder/Upkeep";

interface Me {
  id: string;
  email: string;
  role: string;
  second?: boolean;
}

const MENU = [
  {
    label: "",
    pages: [{ id: "overview", label: "Overview", icon: LayoutDashboard }],
  },
  {
    label: "Who uses it",
    pages: [
      { id: "people", label: "People", icon: Users },
      { id: "stations", label: "Stations", icon: Building2 },
    ],
  },
  {
    label: "Money",
    pages: [
      { id: "payments", label: "Payments", icon: Receipt },
      { id: "plans", label: "Plans and prices", icon: CreditCard },
      { id: "ways", label: "Ways to pay", icon: Wallet },
      { id: "coupons", label: "Coupons", icon: Tag },
      { id: "till", label: "Payments at the tills", icon: Smartphone },
    ],
  },
  {
    label: "The app",
    pages: [
      { id: "notices", label: "Messages to everybody", icon: Megaphone },
      { id: "pages", label: "Pages on and off", icon: ToggleRight },
    ],
  },
  {
    label: "Upkeep",
    pages: [
      { id: "health", label: "Health", icon: Activity },
      { id: "errors", label: "Errors", icon: AlertTriangle },
      { id: "data", label: "Data and backups", icon: Database },
    ],
  },
  {
    label: "Safety",
    pages: [
      { id: "founders", label: "Founders and sign-in", icon: ShieldCheck },
      { id: "guard", label: "Who was here", icon: MonitorSmartphone },
      { id: "audit", label: "Audit list", icon: History },
    ],
  },
];
const IDS = MENU.flatMap((g) => g.pages.map((p) => p.id));

/** Links to the pages of the earlier console. */
const OLD: Record<string, string> = {
  users: "people",
  analytics: "overview",
  security: "founders",
  backup: "data",
  datamgmt: "data",
  dbquery: "data",
  storage: "data",
  paymentmethods: "ways",
  pricing: "plans",
  paywall: "plans",
  subdash: "payments",
  payouts: "payments",
  trialanalytics: "stations",
  system: "health",
  healthchecks: "health",
  performance: "health",
  secrets: "health",
  envvars: "health",
  jobs: "health",
  errortracker: "errors",
  logstreams: "errors",
  flags: "pages",
  announcements: "notices",
  notifications: "notices",
  maintenance: "notices",
  maintwindows: "notices",
  blocklist: "people",
  sessions: "guard",
  rolematrix: "founders",
};

const IDLE = 20 * 60_000;

export default function FounderAccess() {
  const go = useNavigate();
  const [q, setQ] = useSearchParams();
  const asked = q.get("s") || "overview";
  const page = IDS.includes(asked) ? asked : OLD[asked] || "overview";
  const id = q.get("id") || undefined;
  const [me, setMe] = useState<Me | null>(null);
  const [gate, setGate] = useState<"look" | "password" | "code">("look");
  const [why, setWhy] = useState("");
  const [menu, setMenu] = useState(false);

  const look = useCallback(async () => {
    try {
      setMe(await founder<Me>("me"));
      setWhy("");
    } catch (e) {
      const x = e as FounderError;
      setMe(null);
      setGate(x.needCode ? "code" : "password");
      // Nobody signed in yet is not a fault.
      setWhy(x.status === 401 || x.needCode ? "" : x.message);
    }
  }, []);
  useEffect(() => {
    void look();
    const { data } = getSupabaseClient().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setMe(null);
        setGate("password");
      }
    });
    return () => data.subscription.unsubscribe();
  }, [look]);

  // Guarded actions ask for a new code, wherever they are.
  const [ask, setAsk] = useState<{ answer: (ok: boolean) => void } | null>(
    null,
  );
  useEffect(() => {
    onCodeNeeded(
      () =>
        new Promise((done) =>
          setAsk({
            answer: (ok) => {
              setAsk(null);
              done(ok);
            },
          }),
        ),
    );
    return () => onCodeNeeded(async () => false);
  }, []);

  // A console that was left open closes by itself.
  const signedIn = !!me;
  const second = !!me?.second;
  useEffect(() => {
    if (!signedIn) return;
    let last = Date.now();
    const moved = () => {
      last = Date.now();
    };
    const signs = ["pointerdown", "keydown", "scroll"] as const;
    signs.forEach((n) =>
      window.addEventListener(n, moved, { passive: true, capture: true }),
    );
    const timer = setInterval(() => {
      if (Date.now() - last < IDLE) return;
      setMe(null);
      setGate(second ? "code" : "password");
      setWhy("Nothing was done for 20 minutes, so the console closed.");
    }, 15_000);
    return () => {
      clearInterval(timer);
      signs.forEach((n) =>
        window.removeEventListener(n, moved, { capture: true }),
      );
    };
  }, [signedIn, second]);

  // The second step can have been turned on a moment ago.
  useEffect(() => {
    if (signedIn && !second) void look();
  }, [page, signedIn, second, look]);

  const open = (s: string, item?: string) => {
    setQ(item ? { s, id: item } : { s });
    setMenu(false);
    window.scrollTo(0, 0);
  };

  if (!me)
    return (
      <Gate
        gate={gate}
        why={why}
        setWhy={setWhy}
        back={() => go("/")}
        done={look}
      />
    );

  const nav = (
    <nav aria-label="Founder Console" className="space-y-4 p-3">
      {MENU.map((g) => (
        <div key={g.label || "top"}>
          {g.label && (
            <p className="mb-1 px-3 text-xs font-semibold text-gray-600 dark:text-gray-300">
              {g.label}
            </p>
          )}
          {g.pages.map(({ id: to, label, icon: Icon }) => (
            <button
              key={to}
              type="button"
              aria-current={page === to ? "page" : undefined}
              onClick={() => open(to)}
              className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 text-left text-sm ${
                page === to
                  ? "bg-blue-100 font-semibold text-blue-900 dark:bg-blue-900/60 dark:text-blue-100"
                  : "text-gray-800 hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              <Icon size={17} className="shrink-0" /> {label}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
  const PAGES: Record<string, ReactNode> = {
    overview: <Overview open={open} />,
    people: <People open={open} />,
    stations: <Stations id={id} open={open} />,
    payments: <Payments open={open} />,
    plans: <Plans />,
    ways: <Ways />,
    coupons: <Coupons />,
    till: <TillPayments />,
    notices: <Notices />,
    pages: <PagesOnOff />,
    health: <Health />,
    errors: <Errors />,
    data: <Data open={open} />,
    founders: <Founders me={me} />,
    guard: <Guard />,
    audit: <Traces />,
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-white">
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800">
        <button
          type="button"
          aria-label="Menu"
          aria-expanded={menu}
          className="flex h-11 w-11 shrink-0 items-center justify-center lg:hidden"
          onClick={() => setMenu(!menu)}
        >
          {menu ? (
            <X size={22} className="shrink-0" />
          ) : (
            <Menu size={22} className="shrink-0" />
          )}
        </button>
        <h1 className="min-w-0 flex-1 truncate text-base font-bold">
          Founder Console
        </h1>
        <span className="hidden truncate text-sm text-gray-600 dark:text-gray-300 sm:inline">
          {me.email}
        </span>
        <button
          type="button"
          className="btn btn-outline !w-auto shrink-0"
          onClick={() => go("/")}
        >
          <ArrowLeft size={16} />{" "}
          <span className="hidden sm:inline">To the app</span>
        </button>
        <button
          type="button"
          className="btn btn-outline !w-auto shrink-0"
          aria-label="Sign out"
          onClick={() =>
            void getSupabaseClient().auth.signOut({ scope: "local" })
          }
        >
          <LogOut size={16} />
        </button>
      </header>
      <div className="mx-auto flex max-w-7xl">
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-60 shrink-0 overflow-y-auto border-r border-gray-200 dark:border-gray-700 lg:block">
          {nav}
        </aside>
        {menu && (
          <div className="fixed inset-x-0 bottom-0 top-14 z-20 overflow-y-auto bg-white dark:bg-gray-800 lg:hidden">
            {nav}
          </div>
        )}
        <main className="min-w-0 flex-1 space-y-4 p-3 sm:p-5">
          {!me.second && page !== "founders" && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-red-600 bg-white p-4 text-sm dark:border-red-400 dark:bg-gray-800"
            >
              <p className="min-w-0 flex-1 basis-60">
                <b>Your password alone opens this console.</b> Turn on the
                second step. Until then payment methods, founders, backups and
                other guarded things stay locked.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => open("founders")}
              >
                Turn it on
              </button>
            </div>
          )}
          {PAGES[page]}
        </main>
      </div>
      {ask && <NewCode answer={ask.answer} />}
    </div>
  );
}

/** A guarded action wants a code that is not old. */
function NewCode({ answer }: { answer: (ok: boolean) => void }) {
  const [code, setCode] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Enter your code"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <form
        className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 dark:bg-gray-800"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setWhy("");
          const ok = await checkCode(code).catch(() => false);
          setBusy(false);
          if (ok) answer(true);
          else setWhy("The code is not right. Try the newest one.");
        }}
      >
        <h2 className="text-lg font-semibold">Enter your code</h2>
        <p className="text-sm text-gray-700 dark:text-gray-200">
          This is guarded. Enter the 6 numbers your app shows now.
        </p>
        <input
          autoFocus
          required
          aria-label="Code from the app"
          inputMode="numeric"
          autoComplete="one-time-code"
          className={inputClass}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {why && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {why}
          </p>
        )}
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Go on
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => answer(false)}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function Gate({
  gate,
  why,
  setWhy,
  back,
  done,
}: {
  gate: "look" | "password" | "code";
  why: string;
  setWhy: (v: string) => void;
  back: () => void;
  done: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const work = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setWhy("");
    setSaid("");
    try {
      const bad = await f();
      if (bad) setWhy(bad);
      else await done();
    } catch (e) {
      setWhy((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4 dark:bg-gray-900">
      <div className="w-full max-w-sm space-y-4 rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">
            Founder Access
          </h1>
          <p className="text-sm text-gray-700 dark:text-gray-200">
            {gate === "code"
              ? "Enter the code from your authenticator app."
              : "Only for the people who run FuelPro."}
          </p>
        </div>
        {gate === "look" ? (
          <p role="status" className="text-sm text-gray-700 dark:text-gray-200">
            One moment…
          </p>
        ) : gate === "code" ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void work(async () =>
                (await checkCode(code))
                  ? undefined
                  : "The code is not right. Try the newest one.",
              );
            }}
          >
            <input
              aria-label="Code from the app"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              placeholder="6 numbers"
              className={inputClass}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary w-full"
              disabled={busy}
            >
              {busy ? "Checking…" : "Go on"}
            </button>
          </form>
        ) : (
          <form
            className="space-y-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void work(async () => {
                if (!name.trim() || !password)
                  return "Enter your email or sign-in name, and your password.";
                const r = await signInFounder(name.trim(), password);
                return r.success ? undefined : r.error;
              });
            }}
          >
            <input
              aria-label="Email or sign-in name"
              autoComplete="username"
              placeholder="Email or sign-in name"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              type="password"
              aria-label="Password"
              autoComplete="current-password"
              placeholder="Password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary w-full"
              disabled={busy}
            >
              {busy ? "Signing in…" : "Sign in"}
            </button>
            <button
              type="button"
              disabled={busy}
              className="text-sm text-blue-700 underline dark:text-blue-300"
              onClick={async () => {
                setWhy("");
                if (!name.includes("@"))
                  return setWhy("Write your email above first.");
                const r = await requestPasswordReset(name.trim());
                if (r.success)
                  setSaid("If this account exists, an email is on its way.");
                else setWhy(r.error || "The email could not be sent.");
              }}
            >
              I forgot my password
            </button>
          </form>
        )}
        {why && (
          <p
            role="alert"
            className="text-sm font-medium text-red-700 dark:text-red-300"
          >
            {why}
          </p>
        )}
        {said && (
          <p role="status" className="text-sm text-gray-700 dark:text-gray-200">
            {said}
          </p>
        )}
        <button type="button" className="btn btn-outline w-full" onClick={back}>
          <ArrowLeft size={16} /> Back to FuelPro
        </button>
      </div>
    </div>
  );
}

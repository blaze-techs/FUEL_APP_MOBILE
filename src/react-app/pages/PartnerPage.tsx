/**
 * The page of one partner: a customer, a supplier, a driver, an invoice. The
 * server works it out from the station's records each time it is opened.
 */
import {
  Clock,
  Copy,
  CreditCard,
  Download,
  FileUp,
  Fuel,
  Home,
  Loader2,
  Mail,
  MessageSquarePlus,
  Phone,
  Printer,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { AskChange } from "@/react-app/components/access/AskChange";
import { DataTable } from "@/react-app/components/access/DataTable";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { SectionNav } from "@/react-app/components/ui/SectionNav";
import type { ChangeKind } from "@/react-app/lib/change-kinds";
import {
  askPartnerChange,
  CUSTOMER_MINI_SITE_FILE_CATEGORIES,
  EXTERNAL_PORTAL_LABELS,
  lookAtPartnerPage,
  listCustomerMiniSiteFiles,
  customerPaymentResult,
  requestCustomerMiniSitePayment,
  uploadCustomerMiniSiteFile,
  type CustomerMiniSiteFile,
  type CustomerMiniSiteFileCategory,
  type PartnerLook,
} from "@/react-app/lib/external-mini-site-service";
import { whatsappLink } from "@/react-app/lib/mini-site-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { printElement } from "@/react-app/lib/unified-print";
import { isWindowVisible } from "@/react-app/lib/visibility";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const MONEY =
  /amount|balance|limit|price|total|owe|available|spending|bought|owes/i;
const WHY = {
  missing: "This page is not there any more. Ask the station for a new link.",
  expired: "The time of this link is over. Ask the station for a new one.",
  offline: "The page could not be read. Check your internet and try again.",
};
type Part = "home" | "pay" | "papers" | "ask";

export default function PartnerPage() {
  const { token = "" } = useParams();
  const [look, setLook] = useState<PartnerLook | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<Part>("home");
  const page = useRef<HTMLElement>(null);
  const load = useCallback(async () => {
    setBusy(true);
    const next = await lookAtPartnerPage(token);
    setBusy(false);
    // Without a connection, what is on the screen stays and says so.
    setStale(next.state === "offline");
    setLook((old) =>
      next.state === "offline" && old?.state === "ok" ? old : next,
    );
  }, [token]);
  useEffect(() => {
    void load();
    const again = () => {
      if (isWindowVisible()) void load();
    };
    const t = setInterval(again, 60_000);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  const doc = look?.state === "ok" ? look.document : null;
  useEffect(() => {
    if (!doc) return;
    const old = document.title;
    document.title = `${doc.entityName}, ${doc.stationName}`;
    return () => {
      document.title = old;
    };
  }, [doc]);

  if (!look)
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-100 text-gray-900 dark:bg-gray-950 dark:text-white">
        <p role="status" className="flex items-center gap-2">
          <Loader2 className="animate-spin" size={20} /> Opening the page.
        </p>
      </main>
    );
  if (!doc)
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-100 p-4 dark:bg-gray-950">
        <div
          role="alert"
          className={`${box} max-w-md space-y-3 text-gray-900 dark:text-white`}
        >
          <h1 className="text-lg font-semibold">This page does not open</h1>
          <p className="text-sm">{WHY[look.state as keyof typeof WHY]}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void load()}
          >
            Try again
          </button>
        </div>
      </main>
    );

  const money = (n: number) =>
    `${doc.currencySymbol || ""} ${n.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
  const say = (label: string, v: string | number) =>
    typeof v === "number"
      ? MONEY.test(label)
        ? money(v)
        : v.toLocaleString("en")
      : v;
  const customer = doc.kind === "customer";
  const days = Math.ceil((Date.parse(doc.expiresAt) - Date.now()) / 86_400_000);
  const waits = (doc.requests || []).filter(
    (r) => r.status === "waiting" && Date.parse(r.until) > Date.now(),
  ).length;
  return (
    <div className="min-h-screen bg-gray-100 pb-10 text-gray-900 dark:bg-gray-950 dark:text-white">
      <header className="border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-4">
          {doc.logo ? (
            <img
              src={doc.logo}
              alt=""
              className="h-12 w-12 rounded-lg bg-white object-contain"
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-amber-400 text-slate-950">
              <Fuel size={24} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              {doc.stationName}
            </p>
            <h1 className="break-words text-xl font-bold">{doc.entityName}</h1>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-outline btn-sm !w-auto"
              aria-label="Look again"
              disabled={busy}
              onClick={() => void load()}
            >
              <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm !w-auto"
              aria-label="Print this page"
              onClick={() =>
                page.current &&
                void printElement(page.current, {
                  title: `${doc.entityName}, ${doc.stationName}`,
                })
              }
            >
              <Printer size={15} />
            </button>
          </div>
        </div>
        <p
          role="status"
          className="mx-auto flex max-w-5xl flex-wrap gap-x-4 px-4 pb-3 text-xs text-gray-700 dark:text-gray-300"
        >
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden
              className={`h-2 w-2 rounded-full ${stale ? "bg-amber-500" : "bg-emerald-500"}`}
            />
            {stale ? "No connection. As it was on " : "From the books on "}
            {new Date(doc.asAt).toLocaleString("en-GB", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </span>
          <span className="flex items-center gap-1">
            <Clock size={12} /> Open for {days} more{" "}
            {days === 1 ? "day" : "days"}
          </span>
        </p>
      </header>
      <main ref={page} className="mx-auto max-w-5xl space-y-4 px-4 py-4">
        {typeof doc.balance === "number" && (
          <section aria-label="To be paid" className={box}>
            <p className="text-sm text-gray-700 dark:text-gray-200">
              {doc.balance > 0 ? "To be paid" : "Nothing to be paid"}
            </p>
            <p className="text-3xl font-bold tabular-nums">
              {money(Math.max(0, doc.balance))}
            </p>
            {doc.balance > 0 && doc.paymentMethods.length > 0 && (
              <button
                type="button"
                className="btn btn-primary mt-3 !w-auto"
                onClick={() => setAt("pay")}
              >
                <CreditCard size={16} /> How to pay
              </button>
            )}
          </section>
        )}
        <SectionNav<Part>
          label={EXTERNAL_PORTAL_LABELS[doc.kind]}
          items={[
            { id: "home", label: "Overview", icon: Home },
            ...(doc.paymentMethods.length &&
            (customer || doc.kind === "invoice")
              ? [{ id: "pay" as const, label: "Pay", icon: CreditCard }]
              : []),
            ...(customer
              ? [{ id: "papers" as const, label: "Papers", icon: FileUp }]
              : []),
            {
              id: "ask",
              label: "Ask the station",
              icon: MessageSquarePlus,
              badge: waits,
            },
          ]}
          active={at}
          onChange={setAt}
        />
        {at === "pay" ? (
          <Pay doc={doc} token={token} money={money} />
        ) : at === "papers" ? (
          <Papers token={token} />
        ) : at === "ask" ? (
          <AskChange
            kinds={
              (["customer", "supplier", "loyalty", "communication"].includes(
                doc.kind,
              )
                ? ["contact", "note"]
                : ["note"]) as ChangeKind[]
            }
            fuels={[]}
            customers={[]}
            requests={doc.requests || []}
            minutes={doc.waitMinutes || 30}
            station={doc.stationName}
            send={async (kind, data) => {
              const wrong = await askPartnerChange(token, kind, data);
              if (!wrong) void load();
              return wrong;
            }}
          />
        ) : (
          <>
            {doc.sections.map((s) => (
              <section key={s.key} aria-label={s.title} className={box}>
                <h2 className="mb-2 font-semibold">{s.title}</h2>
                {s.rows && (
                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                    {s.rows.map((r) => (
                      <div
                        key={r.label}
                        className="flex flex-wrap justify-between gap-x-3"
                      >
                        <dt className="text-gray-700 dark:text-gray-300">
                          {r.label}
                        </dt>
                        <dd className="min-w-0 break-words font-medium">
                          {say(r.label, r.value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                {s.data && s.columns && (
                  <DataTable
                    name={`${doc.entityName} ${s.title}`}
                    rows={s.data}
                    empty=""
                    columns={s.columns.map((label, i) => ({
                      label,
                      of: (r) => r[i] ?? "",
                      show: (r) => say(label, r[i] ?? ""),
                      number: typeof s.data![0]?.[i] === "number",
                    }))}
                  />
                )}
              </section>
            ))}
            {!doc.sections.length && (
              <Empty>Nothing is written down yet.</Empty>
            )}
            <section aria-label="The station" className={`${box} text-sm`}>
              <h2 className="mb-2 font-semibold">{doc.stationName}</h2>
              {doc.stationLocation && <p>{doc.stationLocation}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                {doc.stationPhone && (
                  <>
                    <a
                      className="btn btn-outline btn-sm !w-auto"
                      href={`tel:${doc.stationPhone}`}
                    >
                      <Phone size={14} /> Call
                    </a>
                    <a
                      className="btn btn-outline btn-sm !w-auto"
                      target="_blank"
                      rel="noreferrer"
                      href={whatsappLink(doc.stationPhone)}
                    >
                      WhatsApp
                    </a>
                  </>
                )}
                {doc.stationEmail && (
                  <a
                    className="btn btn-outline btn-sm !w-auto"
                    href={`mailto:${doc.stationEmail}`}
                  >
                    <Mail size={14} /> Email
                  </a>
                )}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

type Doc = Extract<PartnerLook, { state: "ok" }>["document"];

function Pay({
  doc,
  token,
  money,
}: {
  doc: Doc;
  token: string;
  money: (n: number) => string;
}) {
  const [amount, setAmount] = useState(
    doc.balance && doc.balance > 0 ? String(Math.ceil(doc.balance)) : "",
  );
  const [phone, setPhone] = useState(doc.customerPhone || "");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const mpesa = doc.paymentMethods.some((m) => m.kind !== "bank");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section aria-label="How to pay" className={`${box} space-y-3`}>
        <h2 className="font-semibold">How to pay</h2>
        <ul className="space-y-3 text-sm">
          {doc.paymentMethods.map((m) => (
            <li key={m.kind + m.number} className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                {m.label}
                <b className="block text-lg tabular-nums">{m.number}</b>
                {m.accountRef && <span>Account: {m.accountRef}</span>}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm !w-auto"
                aria-label={`Copy ${m.number}`}
                onClick={() =>
                  void navigator.clipboard.writeText(m.number).then(
                    () => toastSuccess("Copied."),
                    () => toastError("It could not be copied."),
                  )
                }
              >
                <Copy size={14} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      {doc.kind === "customer" && mpesa && (
        <form
          aria-label="Pay with M-PESA"
          className={`${box} space-y-3`}
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(amount.replace(/[,\s]/g, ""));
            if (!(n >= 1)) return setSaid("Enter how much you pay.");
            if (phone.replace(/\D/g, "").length < 9)
              return setSaid("Enter the phone number that pays.");
            setBusy(true);
            setSaid("");
            void requestCustomerMiniSitePayment(token, {
              amount: n,
              phoneNumber: phone,
            })
              .then(async (r) => {
                if (!r)
                  return setSaid(
                    "The request could not be sent to the phone. Pay with the number shown here.",
                  );
                setSaid(
                  `Look at the phone ${phone} and enter your M-PESA PIN to pay ${money(n)}.`,
                );
                for (let i = 0; i < 20 && alive.current; i++) {
                  await new Promise((next) => setTimeout(next, 5000));
                  const now = await customerPaymentResult(
                    token,
                    r.transactionId,
                  ).catch(() => null);
                  if (now?.status === "confirmed")
                    return setSaid(
                      `Paid: ${money(n)}${now.receipt ? `, ${now.receipt}` : ""}. The station takes it off your account.`,
                    );
                  if (now?.status === "failed")
                    return setSaid("It was not paid. Nothing was taken.");
                }
                setSaid(
                  "No answer from M-PESA yet. If you entered your PIN, the station will see the payment.",
                );
              })
              .finally(() => setBusy(false));
          }}
        >
          <h2 className="font-semibold">Ask M-PESA on your phone</h2>
          <Field label="Amount">
            <input
              className={inputClass}
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label="Phone that pays">
            <input
              className={inputClass}
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Waiting for M-PESA…" : "Send the request"}
          </button>
          {said && (
            <p role="status" className="text-sm">
              {said}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

function Papers({ token }: { token: string }) {
  const [files, setFiles] = useState<CustomerMiniSiteFile[] | null>(null);
  const [category, setCategory] =
    useState<CustomerMiniSiteFileCategory>("Proof of payment");
  const [busy, setBusy] = useState("");
  const load = useCallback(
    () => listCustomerMiniSiteFiles(token).then(setFiles),
    [token],
  );
  useEffect(() => void load(), [load]);
  const send = async (list: FileList | null) => {
    for (const f of Array.from(list || [])) {
      setBusy(f.name);
      const ok = await uploadCustomerMiniSiteFile(token, f, { category });
      if (ok) toastSuccess(`${f.name} was sent.`);
      else
        toastError(
          `${f.name} was not sent. Use a PDF, photo, Word, Excel, CSV or text file up to 25 MB.`,
        );
    }
    setBusy("");
    await load();
  };
  return (
    <section aria-label="Papers" className={`${box} space-y-4`}>
      <h2 className="font-semibold">Papers between you and the station</h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="What it is" className="min-w-[12rem] flex-1">
          <select
            className={inputClass}
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as CustomerMiniSiteFileCategory)
            }
          >
            {CUSTOMER_MINI_SITE_FILE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <label className="btn btn-primary cursor-pointer">
          <FileUp size={16} /> {busy ? `Sending ${busy}…` : "Choose and send"}
          <input
            type="file"
            multiple
            className="sr-only"
            disabled={!!busy}
            accept=".pdf,.txt,.csv,.jpg,.jpeg,.png,.webp,.xls,.xlsx,.doc,.docx"
            onChange={(e) => {
              void send(e.target.files).finally(() => {
                e.target.value = "";
              });
            }}
          />
        </label>
      </div>
      {!files ? (
        <p role="status" className="text-sm">
          Looking.
        </p>
      ) : !files.length ? (
        <Empty>No paper yet.</Empty>
      ) : (
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1 basis-48 break-words">
                {f.name}
                <span className="block text-xs text-gray-600 dark:text-gray-300">
                  {f.category},{" "}
                  {new Date(f.uploadedAt).toLocaleDateString("en-GB")}
                </span>
              </span>
              {f.downloadUrl && (
                <a
                  className="btn btn-outline btn-sm !w-auto"
                  href={f.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download size={14} /> Open
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

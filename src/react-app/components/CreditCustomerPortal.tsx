/**
 * Customer Portal: every credit customer with their private page. What they
 * owe, whether they have a page and opened it, and sending it to them.
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Copy, Link2, MessageCircle, Search, X } from "lucide-react";
import CustomerBill from "@/react-app/components/CustomerBill";
import { CustomerPaperList } from "@/react-app/components/CustomerPapers";
import { useCustomerInbox } from "@/react-app/hooks/useCustomerInbox";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { nameLikeness } from "@/react-app/lib/customer-names";
import {
  buildPaymentMethods,
  type CreditAccountInput,
} from "@/react-app/lib/customer-portal-service";
import { namesOf, sameCustomer } from "@/react-app/lib/customer-records";
import CustomerAccountLinkPanel from "@/react-app/components/CustomerAccountLinkPanel";
import CustomerRecordsList from "@/react-app/components/CustomerRecordsList";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import {
  usePortalLinks,
  usePortalPages,
  type PortalLink,
} from "@/react-app/hooks/useCustomerPortal";
import { agingOf } from "@/react-app/lib/customer-ledger";
import { todayLocalISO } from "@/react-app/lib/dates";
import { intlPhone } from "@/react-app/lib/intl-phone";
import { miniSiteShareLine } from "@/react-app/lib/mini-site-service";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { recordDay } from "@/react-app/lib/record-fields";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const FILTERS = [
  ["all", "All"],
  ["owes", "Owe money"],
  ["late", "Late"],
  ["none", "Without a page"],
  ["ending", "Page ends soon"],
] as const;
type Filter = (typeof FILTERS)[number][0];
const box =
  "rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800";
const soon = (l: PortalLink | undefined) =>
  !!l && Date.parse(l.expiresAt) - Date.now() < 7 * 86_400_000;

export default function CreditCustomerPortal({
  initialAccountId = "",
}: {
  /** Opens one customer when arriving from the Credit Accounts list. */
  initialAccountId?: string;
} = {}) {
  const pages = usePortalPages();
  const {
    links,
    loading: linksLoading,
    reload,
  } = usePortalLinks(pages.stationId);
  const { accounts, entries, currency, nameShared } = pages;
  const { customers } = useCustomerDebts();
  const papers = useCustomerInbox(pages.stationId).list;
  const [chosen, setChosen] = useState(initialAccountId);
  const [find, setFind] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [making, setMaking] = useState(false);
  const [progress, setProgress] = useState("");
  const [openedAt] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (initialAccountId) setChosen(initialAccountId);
  }, [initialAccountId]);

  const rows = useMemo(() => {
    const today = todayLocalISO();
    const live = new Map<string, PortalLink>();
    for (const l of links)
      if (!l.expired && !l.revoked && !live.has(l.accountId))
        live.set(l.accountId, l);
    return accounts
      .map((a) => {
        const name = String(a.customerName || a.name || "No name");
        // With the fuel statement, as Credit Management counts it. Two
        // accounts with one name cannot be told apart there.
        const debt = nameShared(a)
          ? undefined
          : customers.find((c) => sameCustomer(c.name, name));
        const own = agingOf(a, entries, today);
        return {
          account: a,
          name,
          link: live.get(a.id),
          balance: debt ? debt.owed : own.balance,
          overdue: debt ? debt.overdue : own.overdue,
          oldestDays: debt ? debt.oldestDays : own.oldestDays,
          onStatement: debt?.statement || 0,
          waiting: papers.filter(
            (u) => u.accountId === a.id && u.status === "new",
          ).length,
        };
      })
      .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  }, [accounts, entries, links, customers, nameShared, papers]);
  const word = find.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!word ||
        `${r.name} ${r.account.phone || ""}`.toLowerCase().includes(word)) &&
      (filter === "all" ||
        (filter === "owes" && r.balance > 0) ||
        (filter === "late" && r.overdue > 0) ||
        (filter === "none" && !r.link) ||
        (filter === "ending" && soon(r.link))),
  );
  const money = (n: number) => `${currency} ${formatNumber(n, 2)}`;
  const without = rows.filter((r) => !r.link && r.balance > 0);
  const row = rows.find((r) => r.account.id === chosen);

  const makeAll = async () => {
    setMaking(false);
    let ok = 0;
    for (const [i, r] of without.entries()) {
      setProgress(`${i + 1} of ${without.length}`);
      if (await pages.put(r.account).catch(() => null)) ok++;
    }
    setProgress("");
    await reload();
    if (ok === without.length)
      toastSuccess(
        `${ok} ${ok === 1 ? "page is" : "pages are"} ready to be sent.`,
      );
    else
      toastError(
        `${ok} of ${without.length} pages were made. Try the others again.`,
      );
  };

  if (row) {
    const { account } = row;
    const records = pages.recordsOf(account);
    const limit = Number(account.creditLimit) || 0;
    const recent = entries
      .filter((t) => t.accountId === account.id)
      .sort((a, b) =>
        String(b.date || b.createdAt || "").localeCompare(
          String(a.date || a.createdAt || ""),
        ),
      )
      .slice(0, 5);
    const site = miniSiteShareLine(pages.stationId, "Prices and hours:");
    const text = [
      `${pages.facts.name}, credit account`,
      `Customer: ${row.name}`,
      row.balance < 0
        ? `Paid ahead: ${money(-row.balance)}`
        : `To be paid: ${money(row.balance)}`,
      ...(row.overdue > 0 ? [`Of this is late: ${money(row.overdue)}`] : []),
      ...(limit > 0
        ? [`Credit left: ${money(Math.max(0, limit - row.balance))}`]
        : []),
      ...(recent.length
        ? [
            "",
            "Last entries:",
            ...recent.map(
              (t) =>
                `${recordDay(t.date || t.createdAt)}: ${/pay/i.test(t.type) ? "payment" : "purchase"} ${money(Math.abs(Number(t.amount) || 0))}${t.description ? `, ${t.description}` : ""}`,
            ),
          ]
        : []),
      ...(account.paymentInstructions
        ? ["", String(account.paymentInstructions)]
        : []),
      ...(site ? ["", site] : []),
    ].join("\n");
    return (
      <div className="space-y-4">
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setChosen("")}
        >
          <ArrowLeft size={16} /> All customers
        </button>
        <div>
          <h3 className="text-lg font-bold text-gray-900 dark:text-white">
            {row.name}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {account.phone || "No phone number"}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label={row.balance < 0 ? "Paid ahead" : "Owes you"}
            value={money(Math.abs(row.balance))}
            note={
              row.onStatement
                ? `${money(row.onStatement)} of it on the fuel statement`
                : undefined
            }
            tone={row.balance > 0 ? "warn" : "good"}
          />
          <Stat
            label="Late"
            value={money(row.overdue)}
            note={
              row.overdue > 0
                ? `The oldest part for ${row.oldestDays} days`
                : undefined
            }
            tone={row.overdue > 0 ? "bad" : "good"}
          />
          <Stat label="Limit" value={limit > 0 ? money(limit) : "None"} />
          <Stat
            label="Credit left"
            value={
              limit > 0 ? money(Math.max(0, limit - row.balance)) : "No limit"
            }
          />
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <CustomerAccountLinkPanel
            accountId={account.id}
            links={links}
            onChanged={() => void reload()}
          />
          <section aria-label="Message" className={`${box} space-y-3 p-4`}>
            <h4 className="font-semibold text-gray-900 dark:text-white">
              The figures as a message
            </h4>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-100 p-3 font-sans text-sm text-gray-900 dark:bg-gray-900 dark:text-gray-100">
              {text}
            </pre>
            <div className="flex flex-wrap gap-2">
              <a
                className="btn btn-outline"
                href={`https://wa.me/${intlPhone(account.phone, pages.facts.country)}?text=${encodeURIComponent(text)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={16} /> WhatsApp
              </a>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() =>
                  void navigator.clipboard.writeText(text).then(
                    () => toastSuccess("Message copied."),
                    () => toastError("Select the text and copy it."),
                  )
                }
              >
                <Copy size={16} /> Copy
              </button>
            </div>
          </section>
        </div>
        {pages.nameShared(account) && (
          <p
            role="alert"
            className="rounded-xl border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950"
          >
            More than one account is named {row.name}. Invoices, fuel statements
            and receipts are found by name, so they are left out: one customer
            must not see those of the other. Give each account its own name to
            show them.
          </p>
        )}
        <SameCustomer pages={pages} account={account} name={row.name} />
        <section aria-label="Papers" className={`${box} p-4`}>
          <h4 className="mb-2 font-semibold text-gray-900 dark:text-white">
            Sent by this customer
          </h4>
          <CustomerPaperList accountId={account.id} currency={currency} />
        </section>
        <CustomerBill
          records={records}
          party={{
            stationName: pages.facts.name,
            stationPhone: pages.facts.phone,
            stationEmail: pages.facts.email,
            country: pages.facts.country,
            customerName: row.name,
            currencySymbol: currency,
            asAt: openedAt,
            logo: pages.facts.logo,
            paymentMethods:
              row.link?.document?.paymentMethods ||
              buildPaymentMethods({ bank: pages.company }),
          }}
        />
        {records.length > 0 ? (
          <CustomerRecordsList
            records={records}
            party={{
              stationName: pages.facts.name,
              customerName: row.name,
              currencySymbol: currency,
              asAt: openedAt,
              logo: pages.facts.logo,
            }}
          />
        ) : (
          <Empty>There are no records of this customer yet.</Empty>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-bold text-gray-900 dark:text-white">
          Customer Portal
        </h3>
        <p className="text-sm text-gray-700 dark:text-gray-300">
          Each credit customer can have a private page with what they owe, how
          to pay and their papers, opened from a link without an account.
        </p>
      </div>
      {accounts.length === 0 ? (
        <div className="space-y-3">
          <Empty>
            {pages.loading
              ? "Looking for your customers."
              : "There are no credit customers yet."}
          </Empty>
          {!pages.loading && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigateToTab("credit", { subTab: "accounts" })}
            >
              Add a credit customer
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Customers" value={rows.length} />
            <Stat
              label="With a page"
              value={linksLoading ? "…" : rows.filter((r) => r.link).length}
            />
            <Stat
              label="Owed to you"
              value={money(
                rows.reduce((n, r) => n + Math.max(0, r.balance), 0),
              )}
            />
            <Stat
              label="Late"
              value={money(rows.reduce((n, r) => n + r.overdue, 0))}
              tone={rows.some((r) => r.overdue > 0) ? "bad" : "good"}
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="relative min-w-[12rem] flex-1">
              <span className="sr-only">Search a customer</span>
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
              />
              <input
                type="search"
                className={`${inputClass} !pl-9`}
                placeholder="Search a name or phone number"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
            </label>
            <select
              className={`${inputClass} !w-auto`}
              aria-label="Which customers"
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              {FILTERS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            {without.length > 0 && !linksLoading && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!progress || pages.loading}
                onClick={() => setMaking(true)}
              >
                <Link2 size={16} />
                {progress
                  ? `Making ${progress}`
                  : `Make ${without.length} missing ${without.length === 1 ? "page" : "pages"}`}
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <Empty>No customer fits this search.</Empty>
          ) : (
            <ul
              className={`${box} divide-y divide-gray-200 dark:divide-gray-700`}
            >
              {shown.map((r) => (
                <li key={r.account.id}>
                  <button
                    type="button"
                    onClick={() => setChosen(r.account.id)}
                    className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-white/5"
                  >
                    <span className="min-w-0 flex-1 basis-40">
                      <span className="block break-words font-medium text-gray-900 dark:text-white">
                        {r.name}
                      </span>
                      <span className="block text-sm text-gray-600 dark:text-gray-300">
                        {!r.link
                          ? "No page"
                          : `Page until ${new Date(r.link.expiresAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}`}
                      </span>
                    </span>
                    <span className="text-right text-sm tabular-nums">
                      <span className="block font-semibold text-gray-900 dark:text-white">
                        {r.balance < 0
                          ? `${money(-r.balance)} paid ahead`
                          : money(r.balance)}
                      </span>
                      {r.waiting > 0 && (
                        <span className="block font-medium text-amber-800 dark:text-amber-300">
                          {r.waiting} {r.waiting === 1 ? "paper" : "papers"} to
                          look at
                        </span>
                      )}
                      {r.overdue > 0 && (
                        <span className="block text-red-700 dark:text-red-300">
                          {money(r.overdue)} late
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <section aria-label="Papers" className={`${box} p-4`}>
            <h4 className="mb-2 font-semibold text-gray-900 dark:text-white">
              Sent by customers
            </h4>
            <CustomerPaperList currency={currency} />
          </section>

          <section className={`${box} space-y-3 p-4`} aria-label="Settings">
            <h4 className="font-semibold text-gray-900 dark:text-white">
              For all pages
            </h4>
            <label className="flex items-start gap-2 text-sm text-gray-800 dark:text-gray-200">
              <input
                type="checkbox"
                className="mt-1"
                checked={pages.config.inStep}
                onChange={(e) => pages.setConfig({ inStep: e.target.checked })}
              />
              <span>
                Put new purchases and payments on the pages by itself, while the
                app is open
              </span>
            </label>
            <Field label="A link works for" className="max-w-xs">
              <select
                className={inputClass}
                value={pages.config.expiryDays}
                onChange={(e) =>
                  pages.setConfig({ expiryDays: Number(e.target.value) })
                }
              >
                {[...new Set([7, 30, 90, 180, 365, pages.config.expiryDays])]
                  .sort((a, b) => a - b)
                  .map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
              </select>
            </Field>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              The pages name your phone number, bank account and M-PESA numbers
              from Settings. Check them before you send a link.
            </p>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => navigateToTab("settings", { subTab: "company" })}
            >
              Check them
            </button>
          </section>
        </>
      )}
      {making && (
        <Ask
          title={`Make ${without.length} ${without.length === 1 ? "page" : "pages"}?`}
          yes="Make them"
          onNo={() => setMaking(false)}
          onYes={() => void makeAll()}
        >
          For every customer who owes money and has no page. Nothing is sent:
          you send each link yourself.
        </Ask>
      )}
    </div>
  );
}

/** Statements and invoices under another spelling of the same customer. */
function SameCustomer({
  pages,
  account,
  name,
}: {
  pages: ReturnType<typeof usePortalPages>;
  account: CreditAccountInput;
  name: string;
}) {
  const { strangersOf } = pages;
  const strangers = useMemo(() => strangersOf(), [strangersOf]);
  // As they were linked. `namesOf` leaves out those that count as one.
  const other = account.otherNames || [];
  const like = strangers
    .map((x) => ({ x, n: nameLikeness(name, x) }))
    .filter((s) => s.n >= 0.6)
    .sort((a, b) => b.n - a.n)
    .map((s) => s.x);
  const rest = strangers.filter((x) => !like.includes(x));
  if (!other.length && !strangers.length) return null;
  const link = (x: string) => {
    pages.setOtherNames(account.id, [...other, x]);
    toastSuccess(`What is written for "${x}" now belongs to ${name}.`);
  };
  return (
    <section
      aria-label="Other spellings"
      className={`${box} space-y-3 p-4 text-sm text-gray-800 dark:text-gray-200`}
    >
      <h4 className="font-semibold text-gray-900 dark:text-white">
        Written under another name?
      </h4>
      <p>
        Statements, invoices and receipts find this page by the customer&apos;s
        name. Link other spellings, so that they come here by themselves.
      </p>
      {other.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {other.map((x) => (
            <li
              key={x}
              className="flex items-center gap-1 rounded-full bg-gray-100 pl-3 dark:bg-gray-700"
            >
              {x}
              <button
                type="button"
                aria-label={`Take off ${x}`}
                className="flex h-10 w-10 items-center justify-center"
                onClick={() =>
                  pages.setOtherNames(
                    account.id,
                    other.filter((y) => y !== x),
                  )
                }
              >
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {like.map((x) => (
        <p key={x} className="flex flex-wrap items-center gap-2">
          <span>
            Is <b>{x}</b> the same customer?
          </span>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => link(x)}
          >
            Yes, link it
          </button>
        </p>
      ))}
      {rest.length > 0 && (
        <select
          className={`${inputClass} max-w-xs`}
          aria-label="Link another name"
          value=""
          onChange={(e) => e.target.value && link(e.target.value)}
        >
          <option value="">Choose another name to link</option>
          {rest.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      )}
    </section>
  );
}

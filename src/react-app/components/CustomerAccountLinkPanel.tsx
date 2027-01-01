/**
 * The private page of one credit customer: make it, send it, close it. The
 * portal and the statements use the same one.
 */
import { useEffect, useState } from "react";
import {
  Ban,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import { Ask } from "@/react-app/components/ui/Bits";
import {
  usePortalLinks,
  usePortalPages,
  type PortalLink,
} from "@/react-app/hooks/useCustomerPortal";
import {
  customerPortalShareLine,
  customerPortalUrl,
  fetchCustomerPortalViewStats,
  revokeCustomerPortalLink,
} from "@/react-app/lib/customer-portal-service";
import { intlPhone } from "@/react-app/lib/intl-phone";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const day = (iso: string) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium" })
    : "no end";

export default function CustomerAccountLinkPanel({
  accountId,
  links: given,
  onChanged,
}: {
  accountId: string;
  /** From the list beside it, so that it is not read twice. */
  links?: PortalLink[];
  onChanged?: () => void;
}) {
  const pages = usePortalPages();
  const own = usePortalLinks(given ? undefined : pages.stationId);
  const account = pages.accounts.find((a) => a.id === accountId);
  const mine = (given ?? own.links).filter((l) => l.accountId === accountId);
  const live = mine.filter((l) => !l.expired && !l.revoked);
  const link = live[0];
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [stats, setStats] =
    useState<Awaited<ReturnType<typeof fetchCustomerPortalViewStats>>>(null);
  const token = link?.token;
  useEffect(() => {
    setStats(null);
    if (!token) return;
    let on = true;
    void fetchCustomerPortalViewStats(token).then((s) => on && setStats(s));
    return () => {
      on = false;
    };
  }, [token]);

  if (!account) return null;
  const name = String(account.customerName || account.name || "the customer");
  const reload = async () => {
    await own.reload();
    onChanged?.();
  };
  const run = async (work: () => Promise<unknown>, said: string) => {
    setBusy(true);
    try {
      if (!(await work())) throw new Error();
      await reload();
      toastSuccess(said);
    } catch {
      toastError("That was not saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const later = () =>
    new Date(Date.now() + pages.config.expiryDays * 86_400_000).toISOString();
  const text = customerPortalShareLine(
    token,
    `${name}, your account with ${pages.facts.name}:`,
  );
  const shown = link?.document;

  return (
    <section
      aria-label="Account page"
      className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    >
      <h4 className="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
        <Link2 size={17} /> Account page
      </h4>
      {!link ? (
        <>
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {mine.length
              ? `The last link for ${name} has ended.`
              : `${name} has no page yet.`}{" "}
            On it they see what they owe, how to pay, and their statements,
            invoices and receipts to save or print. Only who has the link can
            open it.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || pages.loading}
            onClick={() =>
              void run(
                () => pages.put(account),
                "The page is ready. Send the link to the customer.",
              )
            }
          >
            <Link2 size={16} />
            {busy ? "One moment…" : "Make the page"}
          </button>
        </>
      ) : (
        <>
          <p className="select-all break-all rounded-lg bg-gray-100 p-2 text-sm text-gray-900 dark:bg-gray-900 dark:text-gray-100">
            {customerPortalUrl(link.token)}
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              className="btn btn-primary"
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
                  () => toastSuccess("Copied, with a line for the customer."),
                  () => toastError("Select the link above and copy it."),
                )
              }
            >
              <Copy size={16} /> Copy
            </button>
            <a
              className="btn btn-outline"
              href={`/account/${link.token}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={16} /> Open
            </a>
          </div>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            {[
              [
                "Opened",
                !stats
                  ? "Not known now"
                  : stats.views === 0
                    ? "Not yet"
                    : `${stats.views} ${stats.views === 1 ? "time" : "times"}${stats.lastViewedAt ? `, last on ${day(new Date(stats.lastViewedAt).toISOString())}` : ""}`,
              ],
              ["Works until", day(link.expiresAt)],
              [
                "Figures of",
                shown?.asAt
                  ? new Date(shown.asAt).toLocaleString("en-GB", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })
                  : "Not known",
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-gray-600 dark:text-gray-400">{k}</dt>
                <dd className="font-medium text-gray-900 dark:text-white">
                  {v}
                </dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy || pages.loading}
              onClick={() =>
                void run(
                  () => pages.put(account, link),
                  "The page shows the figures of now.",
                )
              }
            >
              <RefreshCw size={16} /> Update now
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy || pages.loading}
              onClick={() =>
                void run(
                  () => pages.put(account, link, later()),
                  `The link works ${pages.config.expiryDays} days from today.`,
                )
              }
            >
              Keep it {pages.config.expiryDays} days more
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy}
              onClick={() => setClosing(true)}
            >
              <Ban size={16} /> Close the page
            </button>
          </div>
          {live.length > 1 && (
            <p className="text-sm text-gray-700 dark:text-gray-300">
              {live.length} links of this customer still work. Closing the page
              ends all of them.
            </p>
          )}
        </>
      )}
      {closing && (
        <Ask
          title={`Close the page of ${name}?`}
          yes="Close it"
          onNo={() => setClosing(false)}
          onYes={() => {
            setClosing(false);
            void run(
              async () =>
                (
                  await Promise.all(
                    live.map((l) =>
                      revokeCustomerPortalLink(
                        l.token,
                        l.stationId || pages.stationId,
                      ),
                    ),
                  )
                ).every(Boolean),
              "The link does not open any more.",
            );
          }}
        >
          The link stops working at once. You can make a new page later, with
          another link.
        </Ask>
      )}
    </section>
  );
}

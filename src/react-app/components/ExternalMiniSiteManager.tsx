/**
 * Pages for partners: customers, drivers, suppliers and others. A link only
 * says who it is for; what they see is read from the records here each time.
 */
import {
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Link2,
  MessageCircle,
  Trash2,
} from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import {
  createExternalMiniSiteLink,
  EXTERNAL_PORTAL_LABELS,
  externalMiniSiteShareLine,
  externalMiniSiteUrl,
  listCustomerMiniSiteFiles,
  listExternalMiniSiteLinks,
  revokeExternalMiniSiteLink,
  type CustomerMiniSiteFile,
  type ExternalMiniSiteKind,
  type ExternalMiniSiteLinkRecord,
} from "@/react-app/lib/external-mini-site-service";
import {
  whatsappLink,
  type MiniSiteConfig,
} from "@/react-app/lib/mini-site-service";
import {
  filled,
  partnerView,
  type PartnerBooks,
} from "@/react-app/lib/partner-sections";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

type Row = Record<string, any>;
type Link = ExternalMiniSiteLinkRecord & { expired: boolean };
const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const KINDS: Record<ExternalMiniSiteKind, string> = {
  customer: "Customer",
  "fleet-customer": "Fuel card customer",
  driver: "Driver",
  supplier: "Supplier",
  invoice: "One invoice",
  communication: "Contact",
  support: "Complaint",
  loyalty: "Loyalty member",
  service: "Station services",
};

export default function ExternalMiniSiteManager({
  stationIdOverride,
  stationConfig,
}: {
  stationIdOverride?: string;
  stationConfig?: MiniSiteConfig | null;
}) {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const stationId = stationIdOverride || currentStation?.id;
  const accounts = useList("credit_accounts", stationId);
  const moves = useList("credit_transactions", stationId);
  const suppliers = useList("suppliers_data", stationId);
  const orders = useList("purchase_orders", stationId);
  const cards = useList("fleet_cards", stationId);
  const use = useList("fleet_card_usage", stationId);
  const members = useList("loyalty_customers", stationId);
  const contacts = useList("comm_contacts", stationId);
  const messages = useList("comm_messages", stationId);
  const cases = useList("customer_complaints", stationId);
  const books = useMemo<PartnerBooks>(
    () => ({
      compact: {
        invoices: state.invoices,
        clients: state.clients,
        deliveredTo: state.deliveredTo,
        deliveryData: state.deliveryData,
      },
      credit_accounts: accounts,
      credit_transactions: moves,
      suppliers_data: suppliers,
      purchase_orders: orders,
      fleet_cards: cards,
      fleet_card_usage: use,
      loyalty_customers: members,
      comm_contacts: contacts,
      comm_messages: messages,
      customer_complaints: cases,
      mini_site_config: stationConfig,
      station: currentStation as unknown as Row,
    }),
    [
      state.invoices,
      state.clients,
      state.deliveredTo,
      state.deliveryData,
      accounts,
      moves,
      suppliers,
      orders,
      cards,
      use,
      members,
      contacts,
      messages,
      cases,
      stationConfig,
      currentStation,
    ],
  );
  const [kind, setKind] = useState<ExternalMiniSiteKind>("customer");
  const [id, setId] = useState("");
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [see, setSee] = useState(false);
  const [links, setLinks] = useState<Link[] | null>(null);
  const [code, setCode] = useState<{ token: string; picture: string } | null>(
    null,
  );
  const [taking, setTaking] = useState<Link | null>(null);
  const [papers, setPapers] = useState<Record<string, CustomerMiniSiteFile[]>>(
    {},
  );

  const who = useMemo<Array<{ id: string; name: string }>>(() => {
    const from = (rows: Row[]) =>
      rows
        .map((r) => ({
          id: String(r.id),
          name: partnerView(kind, String(r.id), books).name,
        }))
        .filter((r) => r.name)
        .sort((a, b) => a.name.localeCompare(b.name));
    switch (kind) {
      case "customer":
        return from(accounts);
      case "fleet-customer":
      case "driver":
        return from(cards);
      case "supplier":
        return from(suppliers);
      case "loyalty":
        return from(members);
      case "communication":
        return from(contacts);
      case "support":
        return from(cases).map((x) => ({
          ...x,
          name: `${x.name}, ${cases.find((c) => c.id === x.id)?.subject || ""}`,
        }));
      case "invoice":
        return Object.keys(state.invoices || {})
          .map((k) => ({
            id: k,
            name: `${k}, ${partnerView(kind, k, books).name}`,
          }))
          .reverse();
      case "service":
        return stationId
          ? [{ id: stationId, name: currentStation?.name || "Station" }]
          : [];
    }
  }, [
    kind,
    books,
    accounts,
    cards,
    suppliers,
    members,
    contacts,
    cases,
    state.invoices,
    stationId,
    currentStation?.name,
  ]);
  const chosen = who.find((w) => w.id === id) || who[0];
  const view = chosen ? partnerView(kind, chosen.id, books) : null;

  const load = useCallback(async () => {
    setLinks(await listExternalMiniSiteLinks({ stationId }));
  }, [stationId]);
  useEffect(() => void load(), [load]);

  const make = async () => {
    if (!chosen || !view || busy) return;
    setBusy(true);
    const made = await createExternalMiniSiteLink({
      kind,
      entityId: chosen.id,
      entityName: view.name,
      stationId,
      stationName: currentStation?.name || state.companyData?.name || "",
      currencySymbol: resolveCurrencySymbol(
        state.companyData?.currency,
        currentStation?.currency,
      ),
      paymentMethods: [],
      expiryDays: days,
      // Nothing is copied: the page reads the records itself.
      sections: [],
    });
    setBusy(false);
    if (!made) return toastError("The page was not made. Try again.");
    toastSuccess(`The page of ${view.name} is ready. Send the link.`);
    await load();
    void show(made.token);
  };
  const show = async (token: string) =>
    setCode({
      token,
      picture: await QRCode.toDataURL(externalMiniSiteUrl(token), {
        width: 240,
        margin: 1,
      }).catch(() => ""),
    });
  const copy = (token: string) =>
    void navigator.clipboard.writeText(externalMiniSiteUrl(token)).then(
      () => toastSuccess("Link copied."),
      () => toastError("It could not be copied."),
    );

  return (
    <div className="space-y-4">
      <form
        aria-label="Make a partner page"
        className={`${box} space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <h3 className="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
          <Link2 size={18} /> A page for one partner
        </h3>
        <p className="text-sm text-gray-700 dark:text-gray-200">
          It always shows what is in your records at that moment. They can ask
          for a change, which waits for your approval.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="For a">
            <select
              className={inputClass}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as ExternalMiniSiteKind);
                setId("");
              }}
            >
              {Object.entries(KINDS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Who">
            <select
              className={inputClass}
              value={chosen?.id || ""}
              disabled={!who.length}
              onChange={(e) => setId(e.target.value)}
            >
              {!who.length && <option value="">None is written down</option>}
              {who.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Stays open for">
            <select
              className={inputClass}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {[1, 7, 30, 90, 180, 365].map((d) => (
                <option key={d} value={d}>
                  {d === 1 ? "1 day" : `${d} days`}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!chosen || busy}
          >
            {busy ? "Making…" : "Make the page"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!chosen}
            aria-expanded={see}
            onClick={() => setSee((v) => !v)}
          >
            <Eye size={16} /> What they will see
          </button>
        </div>
        {see && view && (
          <ul className="space-y-1 text-sm text-gray-800 dark:text-gray-100">
            {filled(view.sections).map((s) => (
              <li key={s.key}>
                <b>{s.title}</b>:{" "}
                {s.rows
                  ? s.rows.map((r) => `${r.label} ${r.value}`).join(", ")
                  : `${s.data?.length} ${s.data?.length === 1 ? "line" : "lines"}`}
              </li>
            ))}
            {!filled(view.sections).length && (
              <li>Nothing is written down for them yet.</li>
            )}
          </ul>
        )}
      </form>

      {code && (
        <section
          aria-label="Link"
          className={`${box} flex flex-wrap items-center gap-4`}
        >
          {code.picture && (
            <img
              src={code.picture}
              alt="Code of the page, to point a camera at"
              className="h-36 w-36 rounded bg-white p-1"
            />
          )}
          <div className="min-w-0 flex-1 basis-52 space-y-2 text-sm">
            <p className="break-all">{externalMiniSiteUrl(code.token)}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm !w-auto"
                onClick={() => copy(code.token)}
              >
                <Copy size={14} /> Copy
              </button>
              <a
                className="btn btn-outline btn-sm !w-auto"
                target="_blank"
                rel="noreferrer"
                href={
                  view?.phone
                    ? whatsappLink(
                        view.phone,
                        externalMiniSiteShareLine(
                          code.token,
                          "Your page at our station:",
                        ),
                      )
                    : `https://wa.me/?text=${encodeURIComponent(externalMiniSiteShareLine(code.token, "Your page at our station:"))}`
                }
              >
                <MessageCircle size={14} /> WhatsApp
              </a>
            </div>
          </div>
        </section>
      )}

      <section aria-label="Pages that were made" className={box}>
        <h3 className="mb-2 font-semibold text-gray-900 dark:text-white">
          Pages that were made
        </h3>
        {!links ? (
          <p className="text-sm">Looking.</p>
        ) : !links.length ? (
          <Empty>None yet.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
            {links.map((l) => (
              <li key={l.token} className="space-y-2 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 basis-44 break-words text-gray-900 dark:text-white">
                    <b>{l.entityName}</b>, {KINDS[l.kind]?.toLowerCase()}
                    <span className="block text-xs text-gray-600 dark:text-gray-300">
                      {l.expired ? "Ended on " : "Open until "}
                      {new Date(l.expiresAt).toLocaleDateString("en-GB", {
                        dateStyle: "medium",
                      })}
                    </span>
                  </span>
                  {!l.expired && (
                    <>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm !w-auto"
                        onClick={() => void show(l.token)}
                      >
                        Share
                      </button>
                      <a
                        className="btn btn-outline btn-sm !w-auto"
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open the page of ${l.entityName}`}
                        href={externalMiniSiteUrl(l.token)}
                      >
                        <ExternalLink size={14} />
                      </a>
                      {l.kind === "customer" && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm !w-auto"
                          onClick={() =>
                            void listCustomerMiniSiteFiles(l.token).then((f) =>
                              setPapers((p) => ({ ...p, [l.token]: f })),
                            )
                          }
                        >
                          <FileText size={14} /> Papers
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm !w-auto"
                    aria-label={`Close the page of ${l.entityName}`}
                    onClick={() => setTaking(l)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {papers[l.token] && (
                  <ul className="space-y-1 pl-3">
                    {papers[l.token].map((f) => (
                      <li key={f.id}>
                        <a
                          className="underline"
                          href={f.viewUrl || f.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {f.name}
                        </a>
                        , {f.category},{" "}
                        {new Date(f.uploadedAt).toLocaleDateString("en-GB")}
                      </li>
                    ))}
                    {!papers[l.token].length && <li>They sent no paper.</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {taking && (
        <Ask
          title={`Close the page of ${taking.entityName}?`}
          yes="Close it"
          onNo={() => setTaking(null)}
          onYes={() => {
            const l = taking;
            setTaking(null);
            void revokeExternalMiniSiteLink(l.token, stationId).then((ok) => {
              if (!ok) toastError("It was not closed. Try again.");
              else toastSuccess("Closed. The link no longer opens.");
              if (code?.token === l.token) setCode(null);
              void load();
            });
          }}
        >
          The link stops working at once. {EXTERNAL_PORTAL_LABELS[taking.kind]}.
        </Ask>
      )}
    </div>
  );
}

function useList(key: string, stationId: string | undefined): Row[] {
  const { data } = useCloudKV<Row[]>(key, stationId, []);
  return useMemo(
    () => (Array.isArray(data) ? data.filter((x) => x?.id) : []),
    [data],
  );
}

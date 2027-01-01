/**
 * Statement or invoice for any period and any vehicles. On the customer's page
 * and in the owner's portal: both get the same figures.
 */
import { useMemo, useState } from "react";
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Printer,
} from "lucide-react";
import { PdfDialog } from "@/react-app/components/PdfPreview";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import {
  billsFor,
  billSources,
  periodOf,
  periodStatement,
  periodText,
  vehiclesIn,
  type Bill,
} from "@/react-app/lib/customer-bill";
import {
  downloadRecordCsv,
  printRecord,
  recordFileName,
  recordToPdf,
  type RecordParty,
} from "@/react-app/lib/customer-record-files";
import type { CustomerRecord } from "@/react-app/lib/customer-records";
import type { PortalPaymentMethod } from "@/react-app/lib/customer-portal-service";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import type { BuiltPdf } from "@/react-app/lib/invoice-pdf";

export interface BillParty extends RecordParty {
  stationPhone?: string;
  stationEmail?: string;
  country?: string;
  paymentMethods: PortalPaymentMethod[];
}

const monthStart = (back: number) => {
  const d = new Date();
  return localDateISO(new Date(d.getFullYear(), d.getMonth() - back, 1));
};
const monthEnd = (back: number) => {
  const d = new Date();
  return localDateISO(new Date(d.getFullYear(), d.getMonth() - back + 1, 0));
};
const daysAgo = (n: number) => {
  const d = new Date();
  return localDateISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n));
};

async function invoicePdf(
  b: Bill,
  party: BillParty,
  range: string,
  source: string,
): Promise<BuiltPdf> {
  const { buildInvoicePdf } = await import("@/react-app/lib/invoice-pdf");
  const bank = party.paymentMethods.find((m) => m.kind === "bank");
  const mpesa = party.paymentMethods.filter((m) => m.kind !== "bank");
  return buildInvoicePdf({
    companyData: {
      name: party.stationName,
      contacts: party.stationPhone,
      email: party.stationEmail,
      logo: party.logo,
    },
    currency: party.currencySymbol,
    documentType: "invoice",
    invoiceNumber: b.number,
    invoiceDate: todayLocalISO(),
    customerName: party.customerName,
    quantityLabel: "Litres",
    invoiceItems: b.lines.map((l) => ({
      desc: [l.day.split("-").reverse().join("/"), l.vehicle || l.text, l.fuel]
        .filter(Boolean)
        .join(", "),
      qty: l.litres || 1,
      price: l.litres ? l.amount / l.litres : l.amount,
      total: l.amount,
    })),
    subtotal: b.total,
    totalDue: b.total,
    notes: [
      `Fuel supplied${b.vehicle ? ` to ${b.vehicle}` : ""} (${range}), from the ${source.toLowerCase()} as it was on ${new Date(party.asAt).toLocaleDateString("en-GB")}. Payments already made are on the statement.`,
      ...mpesa.map(
        (m) =>
          `${m.label}: ${m.number}${m.accountRef ? `, account ${m.accountRef}` : ""}`,
      ),
      ...(party.country === "KE" ? ["This is not an eTIMS tax invoice."] : []),
    ].join("\n"),
    ...(bank && {
      bankDetails: {
        bankName: bank.label,
        accountName: bank.accountRef || "",
        accountNumber: bank.number,
      },
    }),
  });
}

export default function CustomerBill({
  records,
  party,
}: {
  records: CustomerRecord[];
  party: BillParty;
}) {
  const sources = useMemo(() => billSources(records), [records]);
  const [chosen, setChosen] = useState("");
  const source = sources.find((s) => s.id === chosen) || sources[0];
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [only, setOnly] = useState<string[]>([]);
  const [each, setEach] = useState(false);
  const [view, setView] = useState<{
    title: string;
    build: () => Promise<BuiltPdf>;
  } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!source) return null;

  const money = (n: number) =>
    `${n < 0 ? "-" : ""}${party.currencySymbol} ${Math.abs(n).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const wrong = !!from && !!to && from > to;
  const period = periodOf(source, from, to);
  const vehicles = vehiclesIn(source, from, to);
  const bills = wrong
    ? []
    : billsFor(source, {
        from,
        to,
        vehicles: only.filter((k) => vehicles.some((v) => v.key === k)),
        each,
        customer: party.customerName,
      });
  const range = periodText(from, to);
  const statement = () => periodStatement(source, from, to);
  const presets: Array<[string, string, string]> = [
    ["All days", "", ""],
    ["This month", monthStart(0), todayLocalISO()],
    ["Last month", monthStart(1), monthEnd(1)],
    ["Last 7 days", daysAgo(6), todayLocalISO()],
  ];
  const run = async (name: string, what: () => Promise<unknown>) => {
    setBusy(name);
    setError("");
    try {
      await what();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy("");
    }
  };
  const allInvoices = () =>
    run("all", async () => {
      const { outputPdf } = await import("@/react-app/lib/invoice-pdf");
      for (const b of bills) {
        await outputPdf(
          await invoicePdf(b, party, range, source.label),
          "download",
        );
        // Browsers drop downloads that come all at once.
        await new Promise((r) => setTimeout(r, 400));
      }
    });
  const chip = (on: boolean) =>
    `min-h-10 rounded-full border px-3 text-sm ${
      on
        ? "border-emerald-700 bg-emerald-50 font-semibold text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/10 dark:text-emerald-200"
        : "border-gray-300 text-gray-800 dark:border-white/20 dark:text-gray-200"
    }`;

  return (
    <section
      aria-label="Statement and invoice"
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-white/5 sm:p-5"
    >
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
          <FileText className="h-4 w-4 text-emerald-600" /> Statement and
          invoice
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Choose the days and the vehicles.
        </p>
      </div>
      {sources.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {sources.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s === source}
              className={chip(s === source)}
              onClick={() => {
                setChosen(s.id);
                setOnly([]);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {presets.map(([label, a, b]) => (
          <button
            key={label}
            type="button"
            aria-pressed={from === a && to === b}
            className={chip(from === a && to === b)}
            onClick={() => {
              setFrom(a);
              setTo(b);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From">
          <input
            type="date"
            className={inputClass}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label="Until">
          <input
            type="date"
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
      </div>
      {wrong && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          The first day is after the last day.
        </p>
      )}
      {source.since && (!from || from < source.since) && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          Single entries are here since{" "}
          {source.since.split("-").reverse().join("/")}. What came before is in
          the amount brought forward.
        </p>
      )}

      {!wrong && (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {(
              [
                ["Brought forward", period.opening],
                ["Supplied", period.supplied],
                ["Paid", period.paid],
                ["Balance", period.closing],
              ] as const
            ).map(([label, n]) => (
              <div key={label}>
                <dt className="text-xs text-gray-600 dark:text-gray-400">
                  {label}
                </dt>
                <dd className="break-words font-semibold tabular-nums text-gray-900 dark:text-white">
                  {money(n)}
                </dd>
              </div>
            ))}
          </dl>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">
              Statement, {range}
            </h3>
            {!period.lines.length ? (
              <Empty>Nothing was written down in these days.</Empty>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    setView({
                      title: `Statement, ${range}`,
                      build: async () => {
                        const r = statement();
                        return {
                          blob: await recordToPdf(r, party),
                          filename: recordFileName(r, party, "pdf"),
                          title: r.title,
                        };
                      },
                    })
                  }
                >
                  <Eye size={16} /> Look at it
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() =>
                    void run("csv", () => downloadRecordCsv(statement(), party))
                  }
                >
                  <FileSpreadsheet size={16} /> Excel (CSV)
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() =>
                    void run("print", () => printRecord(statement(), party))
                  }
                >
                  <Printer size={16} /> Print
                </button>
              </div>
            )}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">
              Invoice, {range}
            </h3>
            {!vehicles.length ? (
              <Empty>No fuel was supplied in these days.</Empty>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={!only.length}
                    className={chip(!only.length)}
                    onClick={() => setOnly([])}
                  >
                    All vehicles
                  </button>
                  {vehicles.map((v) => (
                    <button
                      key={v.key || "none"}
                      type="button"
                      aria-pressed={only.includes(v.key)}
                      className={chip(only.includes(v.key))}
                      onClick={() =>
                        setOnly((l) =>
                          l.includes(v.key)
                            ? l.filter((k) => k !== v.key)
                            : [...l, v.key],
                        )
                      }
                    >
                      {v.label}, {money(v.amount)}
                    </button>
                  ))}
                </div>
                {vehicles.length > 1 && only.length !== 1 && (
                  <label className="flex min-h-10 items-center gap-2 text-sm text-gray-900 dark:text-gray-100">
                    <input
                      type="checkbox"
                      checked={each}
                      onChange={(e) => setEach(e.target.checked)}
                    />
                    One invoice for each vehicle
                  </label>
                )}
                <ul className="divide-y divide-gray-200 dark:divide-white/10">
                  {bills.map((b) => (
                    <li
                      key={b.number}
                      className="flex flex-wrap items-center gap-3 py-2"
                    >
                      <span className="min-w-0 flex-1 basis-44 text-sm">
                        <span className="block break-words font-medium text-gray-900 dark:text-white">
                          {b.vehicle ||
                            (only.length
                              ? `${only.length} vehicles`
                              : "All vehicles")}
                        </span>
                        <span className="block text-gray-600 dark:text-gray-300">
                          {b.lines.length}{" "}
                          {b.lines.length === 1 ? "entry" : "entries"}
                          {b.litres > 0 &&
                            `, ${b.litres.toLocaleString("en")} L`}
                          , {money(b.total)}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() =>
                          setView({
                            title: `Invoice ${b.number}`,
                            build: () =>
                              invoicePdf(b, party, range, source.label),
                          })
                        }
                      >
                        <Eye size={16} /> Look at it
                      </button>
                    </li>
                  ))}
                </ul>
                {bills.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!!busy}
                    onClick={() => void allInvoices()}
                  >
                    <Download size={16} />
                    {busy === "all"
                      ? "Making them…"
                      : `Download all ${bills.length}`}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      {view && (
        <PdfDialog
          title={view.title}
          build={view.build}
          onClose={() => setView(null)}
        />
      )}
    </section>
  );
}

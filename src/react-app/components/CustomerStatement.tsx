/* A statement for one credit customer: what they took, what they paid and what
 * they owe, for any period. */
import { Download, FileText, MessageCircle, Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import CustomerAccountLinkPanel from "@/react-app/components/CustomerAccountLinkPanel";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCreditBook } from "@/react-app/hooks/useCreditBook";
import { PERIODS, periodRange } from "@/react-app/hooks/useReportPeriod";
import { buildStatement } from "@/react-app/lib/credit-statement";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import type {
  CreditTransactionInput,
  InvoiceInput,
} from "@/react-app/lib/customer-portal-service";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { buildWhatsAppWebUrl } from "@/react-app/lib/payslip-delivery";
import { recordDay } from "@/react-app/lib/record-fields";
import { toastError } from "@/react-app/lib/toast";
import { printHtml } from "@/react-app/lib/unified-print";
import { formatNumber } from "@/react-app/utils/formatUtils";

const esc = (s: string) => s.replace(/[<>&]/g, "");

export default function CustomerStatement({
  initialAccountId = "",
}: {
  initialAccountId?: string;
}) {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const { accounts, entries, aging } = useCreditBook();
  const currency = getCurrencySymbol();
  const [accountId, setAccountId] = useState(initialAccountId);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  useEffect(() => {
    if (initialAccountId) setAccountId(initialAccountId);
  }, [initialAccountId]);

  const invoices = useMemo(
    () =>
      // Invoices are keyed by number and do not carry it themselves.
      Object.entries(state.invoices || {}).map(([number, invoice]) => ({
        number,
        ...(invoice as object),
      })),
    [state.invoices],
  );
  const account = accounts.find((a) => a.id === accountId);
  const s = useMemo(
    () => (account ? buildStatement(entries, account.id, from, to) : null),
    [account, entries, from, to],
  );
  const unlisted = (account && aging.get(account.id)?.unlisted) || 0;
  const money = (v: number) => `${currency} ${formatNumber(v, 2)}`;
  const station = currentStation?.name || "Fuel station";
  const period = `${from || "the start"} to ${to || todayLocalISO()}`;
  const line = (r: NonNullable<typeof s>["rows"][number]) => [
    recordDay(r.date || r.createdAt),
    r.description || (r.type === "purchase" ? "Purchase" : "Payment"),
    r.delta > 0 ? formatNumber(r.delta, 2) : "",
    r.delta < 0 ? formatNumber(-r.delta, 2) : "",
    formatNumber(r.balance, 2),
  ];
  const head = ["Date", "Details", "Taken", "Paid", "Balance"];

  const pdf = async () => {
    if (!account || !s) return;
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const doc = new JsPDF();
    const { placeLogo, stationLogo } =
      await import("@/react-app/lib/document-logo");
    await placeLogo(doc, stationLogo(), 156, 9, 40, 22, "right");
    doc.setFont("helvetica", "bold").setFontSize(15);
    doc.text(station, 14, 16);
    doc.setFont("helvetica", "normal").setFontSize(10);
    doc.text(`Statement of account: ${account.customerName}`, 14, 23);
    doc.text(`From ${period}`, 14, 29);
    autoTable(doc, {
      startY: 35,
      head: [head],
      body: [
        ["", "Balance before", "", "", formatNumber(s.opening, 2)],
        ...s.rows.map(line),
      ],
      foot: [
        [
          "",
          "Total",
          formatNumber(s.purchases, 2),
          formatNumber(s.payments, 2),
          formatNumber(s.closing, 2),
        ],
      ],
      showFoot: "lastPage",
      styles: { fontSize: 9 },
      columnStyles: {
        2: { halign: "right" },
        3: { halign: "right" },
        4: { halign: "right" },
      },
      headStyles: { fillColor: [31, 41, 55] },
      footStyles: { fillColor: [229, 231, 235], textColor: 20 },
    });
    doc.save(`Statement ${account.customerName} ${todayLocalISO()}.pdf`);
  };

  const print = () =>
    account &&
    s &&
    void printHtml(
      `<h2>${esc(station)}</h2><p>Statement of account: ${esc(account.customerName)}<br>From ${period}</p><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody><tr><td></td><td>Balance before</td><td></td><td></td><td style="text-align:right">${formatNumber(s.opening, 2)}</td></tr>${s.rows
        .map(
          (r) =>
            `<tr>${line(r)
              .map(
                (c, i) =>
                  `<td${i > 1 ? ' style="text-align:right"' : ""}>${esc(c)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("")}</tbody></table><p><b>Owed: ${money(s.closing)}</b></p>`,
      { title: `Statement ${account.customerName}`, logo: true },
    ).catch((e) => toastError((e as Error).message));

  const whatsapp = () => {
    if (!account || !s) return;
    const text = [
      `*${station}*`,
      `Statement for ${account.customerName}, from ${period}`,
      "",
      `Balance before: ${money(s.opening)}`,
      ...s.rows
        .slice(-15)
        .map(
          (r) =>
            `${recordDay(r.date || r.createdAt)} ${r.description || r.type}: ${r.delta < 0 ? "-" : ""}${money(Math.abs(r.delta))}`,
        ),
      ...(s.rows.length > 15 ? [`(the latest 15 of ${s.rows.length})`] : []),
      "",
      `*Owed: ${money(s.closing)}*`,
    ].join("\n");
    window.open(
      account.phone
        ? buildWhatsAppWebUrl(account.phone, text)
        : `https://wa.me/?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener",
    );
  };

  return (
    <section className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <FileText size={18} /> Customer statement
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Everything a customer took and paid, with the balance after each line.
        </p>
      </div>
      <div className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Customer">
          <select
            className={inputClass}
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            <option value="">Choose a customer</option>
            {[...accounts]
              .sort((a, b) => a.customerName.localeCompare(b.customerName))
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.customerName}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Period">
          <select
            className={inputClass}
            defaultValue="all"
            onChange={(e) => {
              const p = e.target.value as keyof typeof PERIODS;
              const r = periodRange(p);
              setFrom(p === "all" ? "" : r.from);
              setTo(p === "all" ? "" : r.to);
            }}
          >
            {Object.entries(PERIODS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="From">
          <input
            type="date"
            className={inputClass}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label="To">
          <input
            type="date"
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
      </div>

      {!account || !s ? (
        <Empty>
          {accounts.length
            ? "Choose a customer to see the statement."
            : "There are no credit accounts yet."}
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Balance before" value={money(s.opening)} />
            <Stat label="Taken" value={money(s.purchases)} />
            <Stat label="Paid" value={money(s.payments)} tone="good" />
            <Stat
              label={s.closing < 0 ? "Paid ahead" : "Owed"}
              value={money(Math.abs(s.closing))}
              tone={s.closing > 0 ? "warn" : "good"}
            />
          </div>
          {Math.abs(unlisted) >= 0.01 && (
            <p
              role="status"
              className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100"
            >
              The account says {money(account.balanceUsed)} is owed, but{" "}
              {money(Math.abs(unlisted))} of that is in no purchase or payment.
              Credit Accounts can list it as brought forward.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                void pdf().catch((e) => toastError((e as Error).message))
              }
            >
              <Download size={16} /> PDF
            </button>
            <button type="button" className="btn btn-outline" onClick={print}>
              <Printer size={16} /> Print
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                downloadCsv(
                  `statement-${account.customerName.replace(/\s+/g, "-")}-${todayLocalISO()}.csv`,
                  [
                    head,
                    ["", "Balance before", "", "", s.opening],
                    ...s.rows.map((r) => [
                      recordDay(r.date || r.createdAt),
                      r.description || r.type,
                      r.delta > 0 ? r.delta : "",
                      r.delta < 0 ? -r.delta : "",
                      r.balance,
                    ]),
                    ["", "Total", s.purchases, s.payments, s.closing],
                  ],
                )
              }
            >
              CSV
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={whatsapp}
            >
              <MessageCircle size={16} /> WhatsApp
            </button>
          </div>
          {s.rows.length === 0 ? (
            <Empty>Nothing was taken or paid in this period.</Empty>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-gray-300 dark:border-gray-600">
                    {head.map((h, i) => (
                      <th
                        key={h}
                        className={`p-2 ${i > 1 ? "text-right" : "text-left"}`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr
                      key={r.id}
                      className="border-b border-gray-100 dark:border-gray-800"
                    >
                      {line(r).map((c, i) => (
                        <td
                          key={i}
                          className={`p-2 ${i > 1 ? "text-right" : ""} ${i === 4 ? "font-semibold" : ""}`}
                        >
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <CustomerAccountLinkPanel
            account={{
              id: account.id,
              customerName: account.customerName,
              balance: account.balanceUsed,
              creditLimit: account.creditLimit,
              phone: account.phone,
            }}
            transactions={entries as CreditTransactionInput[]}
            invoices={invoices as InvoiceInput[]}
            station={{
              name: currentStation?.name,
              phone: currentStation?.phone,
              email: currentStation?.email,
            }}
            stationId={currentStation?.id}
            currencySymbol={currency}
            compact
          />
        </>
      )}
    </section>
  );
}

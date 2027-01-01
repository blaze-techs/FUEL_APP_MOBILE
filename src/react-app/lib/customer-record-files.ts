/** PDF, CSV and print versions of a customer record. */
import type {
  CustomerRecord,
  RecordCell,
  RecordColumn,
} from "./customer-records";
import { localDateISO } from "./dates";
import { saveFile } from "./file-save";
import { logoHtml, placeLogo } from "./document-logo";
import { printHtml } from "./unified-print";

export interface RecordParty {
  stationName: string;
  customerName: string;
  currencySymbol: string;
  logo?: string;
  /** When these figures were taken. */
  asAt: string;
}

export function formatCell(
  value: RecordCell,
  kind: RecordColumn["kind"],
  symbol = "",
): string {
  if (kind === "text") return String(value ?? "") || "—";
  const amount = Number(value) || 0;
  const formatted = Math.abs(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = amount < 0 ? "-" : "";
  return kind === "money" && symbol
    ? `${sign}${symbol} ${formatted}`
    : `${sign}${formatted}`;
}

const escapeHtml = (v: string) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const asAtText = (party: RecordParty) =>
  `As at ${new Date(party.asAt).toLocaleString()}`;

const omittedText = (record: CustomerRecord) =>
  record.omitted > 0
    ? `Showing the latest ${record.rows.length} entries. Totals include ${record.omitted} earlier ones.`
    : "";

export function recordFileName(
  record: CustomerRecord,
  party: RecordParty,
  extension: string,
): string {
  const safe = (v: string) =>
    v.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "customer";
  return `${safe(record.title)}_${safe(party.customerName)}_${localDateISO(new Date(party.asAt))}.${extension}`;
}

export function recordToCsv(
  record: CustomerRecord,
  party: RecordParty,
): string {
  const cell = (v: RecordCell) => {
    if (typeof v === "number") return String(Math.round(v * 100) / 100);
    // A leading = + - @ would run as a formula when opened in Excel.
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: RecordCell[][] = [
    [record.title],
    [party.stationName],
    ["Customer", party.customerName],
    [asAtText(party)],
    ...(record.omitted ? [[omittedText(record)]] : []),
    [],
    record.columns.map((c) => c.label),
    ...record.rows,
    [],
    ...record.summary.map((s) => [s.label, s.value]),
  ];
  // The BOM makes Excel read names and symbols as UTF-8.
  return `\uFEFF${lines.map((l) => l.map(cell).join(",")).join("\r\n")}`;
}

export function recordToHtml(
  record: CustomerRecord,
  party: RecordParty,
): string {
  const align = (c: RecordColumn) => (c.kind === "text" ? "left" : "right");
  const symbol = party.currencySymbol;
  return `<div style="font:12px/1.45 Arial,Helvetica,sans-serif;color:#000">
<div style="float:right">${logoHtml(party.logo || "")}</div>
<h1 style="font-size:20px;margin:0">${escapeHtml(party.stationName)}</h1>
<h2 style="font-size:16px;margin:4px 0 0">${escapeHtml(record.title)}</h2>
<p style="margin:4px 0 12px">Customer: <strong>${escapeHtml(party.customerName)}</strong><br>${escapeHtml(asAtText(party))}</p>
<table style="width:100%;border-collapse:collapse"><thead><tr>${record.columns
    .map(
      (c) =>
        `<th style="text-align:${align(c)};border-bottom:2px solid #000;padding:4px">${escapeHtml(c.label)}</th>`,
    )
    .join("")}</tr></thead><tbody>${record.rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (v, i) =>
              `<td style="text-align:${align(record.columns[i])};border-bottom:1px solid #ccc;padding:4px">${escapeHtml(formatCell(v, record.columns[i].kind))}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("")}</tbody></table>
${record.summary
  .map(
    (s) =>
      `<p style="margin:8px 0 0;text-align:right">${escapeHtml(s.label)}: <strong>${escapeHtml(formatCell(s.value, s.kind, symbol))}</strong></p>`,
  )
  .join("")}
${record.omitted ? `<p>${escapeHtml(omittedText(record))}</p>` : ""}</div>`;
}

export async function recordToPdf(
  record: CustomerRecord,
  party: RecordParty,
): Promise<Blob> {
  // Loaded on demand: most visitors to the account page only read it.
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  // The built-in PDF fonts are Latin-1; other characters print as garbage.
  const latin = (s: string) => s.replace(/[^\x20-\xFF]/g, "").trim();
  const symbol = latin(party.currencySymbol);
  const doc = new jsPDF();
  const width = doc.internal.pageSize.getWidth();
  await placeLogo(doc, party.logo, width - 54, 10, 40, 26, "right");
  doc.setFont("helvetica", "bold").setFontSize(16);
  doc.text(latin(party.stationName) || "Station", 14, 18);
  doc.setFontSize(12).text(record.title, 14, 26);
  doc.setFont("helvetica", "normal").setFontSize(10);
  doc.text(`Customer: ${latin(party.customerName)}`, 14, 33);
  doc.text(latin(asAtText(party)), 14, 38);
  autoTable(doc, {
    startY: 44,
    head: [record.columns.map((c) => c.label)],
    body: record.rows.map((row) =>
      row.map((v, i) => latin(formatCell(v, record.columns[i].kind)) || "-"),
    ),
    headStyles: { fillColor: [26, 58, 95], textColor: 255 },
    styles: { fontSize: 9 },
    columnStyles: Object.fromEntries(
      record.columns.map((c, i) => [
        i,
        { halign: c.kind === "text" ? ("left" as const) : ("right" as const) },
      ]),
    ),
    didDrawPage: () => {
      const page = doc.getCurrentPageInfo().pageNumber;
      doc.setFontSize(8);
      doc.text(
        `Page ${page}`,
        width - 14,
        doc.internal.pageSize.getHeight() - 8,
        { align: "right" },
      );
    },
  });
  let y = (doc as any).lastAutoTable.finalY + 9;
  const footer = [
    ...record.summary.map(
      (s) => `${s.label}: ${formatCell(s.value, s.kind, symbol)}`,
    ),
    omittedText(record),
  ].filter(Boolean);
  if (y + footer.length * 6 > doc.internal.pageSize.getHeight() - 14) {
    doc.addPage();
    y = 20;
  }
  doc.setFontSize(10);
  for (const line of footer) {
    doc.text(line, width - 14, y, { align: "right" });
    y += 6;
  }
  return doc.output("blob");
}

export async function downloadRecordPdf(
  record: CustomerRecord,
  party: RecordParty,
): Promise<void> {
  const result = await saveFile(
    await recordToPdf(record, party),
    recordFileName(record, party, "pdf"),
    "application/pdf",
  );
  if (!result.ok) throw new Error(result.error || "Could not save the PDF");
}

export async function downloadRecordCsv(
  record: CustomerRecord,
  party: RecordParty,
): Promise<void> {
  const result = await saveFile(
    recordToCsv(record, party),
    recordFileName(record, party, "csv"),
    "text/csv;charset=utf-8",
  );
  if (!result.ok) throw new Error(result.error || "Could not save the file");
}

export function printRecord(
  record: CustomerRecord,
  party: RecordParty,
): Promise<void> {
  return printHtml(recordToHtml(record, party), {
    title: `${record.title} - ${party.customerName}`,
    paper: "a4",
  });
}

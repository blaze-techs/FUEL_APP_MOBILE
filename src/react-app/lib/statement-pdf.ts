import { placeLogo } from "@/react-app/lib/document-logo";
/** The PDF of a customer's fuel statement. */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { StatementPart } from "@/react-app/lib/delivery-ledger";
import {
  fileSafe,
  longDate,
  pdfSymbol,
  type BuiltPdf,
  type InvoicePdfData,
} from "@/react-app/lib/invoice-pdf";
import { recordDay } from "@/react-app/lib/record-fields";
import { formatNumber } from "@/react-app/utils/formatUtils";

export interface StatementPdfData {
  company: InvoicePdfData["companyData"];
  customer: string;
  currency: string;
  from: string;
  to: string;
  order?: string;
  columns: Array<{ key: string; label: string }>;
  part: StatementPart;
  signatures?: { manager?: string; director?: string };
}

export async function buildStatementPdf(
  d: StatementPdfData,
): Promise<BuiltPdf> {
  const doc = new jsPDF();
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const left = 14;
  const right = width - left;
  const symbol = pdfSymbol(d.currency);
  const navy: [number, number, number] = [30, 58, 95];
  const ink: [number, number, number] = [31, 41, 55];
  const font = (size: number, bold = false, color = ink) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const c = d.company || {};
  const logo = await placeLogo(doc, c.logo, left, 10, 45, 24);
  let y = logo ? 10 + logo + 8 : 17;
  font(14, true);
  doc.text(c.name || " ", left, y);
  font(18, true, navy);
  doc.text("FUEL STATEMENT", right, 18, { align: "right" });
  font(9);
  for (const t of [
    c.poBox ? `P.O. Box: ${c.poBox}` : "",
    c.contacts,
    c.email,
  ]) {
    if (!t) continue;
    y += 4.5;
    doc.text(t, left, y);
  }
  y = Math.max(y, 24) + 4;
  doc.setDrawColor(...navy);
  doc.setLineWidth(0.6);
  doc.line(left, y, right, y);
  y += 8;
  font(11, true);
  doc.text(d.customer || "Customer", left, y);
  font(9.5);
  doc.text(
    d.from || d.to
      ? `${d.from ? longDate(d.from) : "Start"} to ${longDate(d.to)}`
      : "All entries",
    right,
    y,
    { align: "right" },
  );
  if (d.order) {
    y += 5;
    doc.text(`Order: ${d.order}`, left, y);
  }
  y += 4;

  const money = (n: unknown) => formatNumber(Number(n) || 0, 2);
  const numeric = new Set(["litres", "amount", "debt"]);
  const cell = (row: any, key: string) => {
    if (key === "amount" || key === "debt") return money(row[key]);
    if (key === "litres")
      return Number(row.litres) ? formatNumber(Number(row.litres), 2) : "";
    if (key === "date") return recordDay(row.date) || String(row.date || "");
    return String(row[key] ?? "");
  };
  const columns = d.columns;
  const brought = columns.map((col, i) =>
    col.key === "debt"
      ? money(d.part.brought)
      : i === 0
        ? "Brought forward"
        : "",
  );
  autoTable(doc, {
    startY: y,
    margin: { left, right: left, bottom: 20 },
    head: [columns.map((x) => x.label)],
    body: [
      ...(d.part.brought ? [brought] : []),
      ...d.part.rows.map((r) => columns.map((x) => cell(r, x.key))),
    ],
    theme: "striped",
    styles: { fontSize: 9, cellPadding: 2, textColor: ink },
    headStyles: { fillColor: navy, textColor: [255, 255, 255] },
    columnStyles: Object.fromEntries(
      columns.flatMap((x, i) =>
        numeric.has(x.key) ? [[i, { halign: "right" as const }]] : [],
      ),
    ),
    didParseCell: (h) => {
      if (h.section === "head" && numeric.has(columns[h.column.index]?.key))
        h.cell.styles.halign = "right";
    },
  });
  y = (doc as any).lastAutoTable.finalY + 8;
  if (y > height - 75) {
    doc.addPage();
    y = 20;
  }
  const sums: Array<[string, string, boolean]> = [
    ["Fuel supplied", `${formatNumber(d.part.supplied, 2)} L`, false],
    ["Payments", `${symbol} ${money(d.part.paid)}`, false],
    [
      d.part.balance < 0 ? "Paid ahead" : "Balance due",
      `${symbol} ${money(Math.abs(d.part.balance))}`,
      true,
    ],
  ];
  for (const [label, value, strong] of sums) {
    font(strong ? 12 : 10, strong, strong ? navy : ink);
    doc.text(label, right - 75, y);
    doc.text(value, right, y, { align: "right" });
    y += strong ? 9 : 6;
  }
  y += 22;
  const sign = (src: string | undefined, label: string, x: number) => {
    if (src)
      try {
        doc.addImage(src, x, y - 20, 45, 18);
      } catch {
        /* an unreadable signature leaves the line empty */
      }
    doc.setDrawColor(156, 163, 175);
    doc.setLineWidth(0.2);
    doc.line(x, y, x + 65, y);
    font(8.5);
    doc.text(label, x, y + 4.5);
  };
  sign(d.signatures?.manager, "Manager", left);
  sign(d.signatures?.director, "Director", width / 2 + 5);

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    font(8);
    doc.text(`Page ${p} of ${pages}`, right, height - 9, { align: "right" });
  }
  doc.setProperties({ title: `Fuel statement ${d.customer}` });
  return {
    blob: doc.output("blob"),
    filename: `FUEL_STATEMENT_${fileSafe(d.customer || "Customer")}.pdf`,
    title: `Fuel statement ${d.customer}`,
  };
}

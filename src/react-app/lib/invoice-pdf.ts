/** PDFs of invoices, quotations and receipts: the same file is shown as the
 * preview, downloaded and shared. */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { formatNumber } from "@/react-app/utils/formatUtils";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { loadLogoAsDataURL } from "@/react-app/utils/exportUtils";
import type {
  PdfTemplate,
  BankPaymentDetails,
} from "@/react-app/lib/invoice-config";

export type { PdfTemplate, BankPaymentDetails };

export interface InvoicePdfData {
  companyData?: {
    name?: string;
    email?: string;
    contacts?: string;
    poBox?: string;
    logo?: string;
    currency?: string;
    bankName?: string;
    branchName?: string;
    accountHolder?: string;
    accountNumber?: string;
  };
  currency?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  customerName?: string;
  customerAddress?: string;
  customerPhone?: string;
  quantityLabel?: string;
  invoiceItems?: Array<{
    desc?: string;
    name?: string;
    qty?: number;
    price?: number;
    total?: number;
  }>;
  totalDue?: number;
  /** Pre-tax subtotal when known. */
  subtotal?: number;
  /** Optional percentage tax to apply to invoice/quotation line prices. */
  taxRate?: number;
  /** Actual recorded tax amount, used for receipts and imported sales. */
  taxAmount?: number;
  /** Indicates source line prices already include tax (e.g. completed POS sales). */
  pricesIncludeTax?: boolean;
  paymentTerms?: string;
  notes?: string;
  termsConditions?: string;
  bankDetails?: Partial<BankPaymentDetails>;
  invoiceTemplate?: PdfTemplate;
  /** Canonical document type prevents cross-labeling between document workflows. */
  documentType?: DocumentPdfType;
  /** Backward-compatible display title; documentType takes precedence. */
  documentTitle?: string;
  /** Quotation expiry date, rendered only when supplied. */
  validUntil?: string;
  dueDate?: string;
  /** Received so far. Shown with the balance. */
  amountPaid?: number;
  discount?: number;
  /** A large mark over the page, such as PAID or VOID. */
  stamp?: string;
}

export type DocumentPdfType = "invoice" | "quotation" | "receipt";

const DOCUMENT_TITLES: Record<DocumentPdfType, string> = {
  invoice: "INVOICE",
  quotation: "QUOTATION",
  receipt: "RECEIPT",
};

function resolveDocumentType(data: InvoicePdfData): DocumentPdfType {
  if (data.documentType) return data.documentType;
  const legacyTitle = (data.documentTitle || "").trim().toUpperCase();
  if (legacyTitle.includes("QUOTATION") || legacyTitle.includes("QUOTE")) {
    return "quotation";
  }
  if (legacyTitle.includes("RECEIPT")) return "receipt";
  return "invoice";
}

function resolveDocumentTitle(data: InvoicePdfData): string {
  return DOCUMENT_TITLES[resolveDocumentType(data)];
}

function recipientLabel(data: InvoicePdfData): string {
  switch (resolveDocumentType(data)) {
    case "quotation":
      return "QUOTATION FOR";
    case "receipt":
      return "PAID BY";
    default:
      return "BILL TO";
  }
}

function numberLabel(data: InvoicePdfData): string {
  switch (resolveDocumentType(data)) {
    case "quotation":
      return "Quote No:";
    case "receipt":
      return "Receipt No:";
    default:
      return "Invoice No:";
  }
}

export function buildBankLines(
  details?: Partial<BankPaymentDetails>,
  legacy?: {
    bankName?: string;
    branchName?: string;
    accountHolder?: string;
    accountNumber?: string;
  },
): string[] {
  const lines: string[] = [];
  const b = details || {};
  if (b.bankName) lines.push("Bank: " + b.bankName);
  if (b.accountName) lines.push(b.accountName);
  if (b.accountNumber) lines.push("Account No: " + b.accountNumber);
  if (b.branch) lines.push("Branch: " + b.branch);
  if (b.swiftBic) lines.push("SWIFT/BIC: " + b.swiftBic);
  if (lines.length === 0 && legacy) {
    if (legacy.bankName) lines.push("BANK: " + legacy.bankName);
    if (legacy.branchName) lines.push("BRANCH: " + legacy.branchName);
    if (legacy.accountHolder) lines.push(legacy.accountHolder);
    if (legacy.accountNumber) lines.push("ACCOUNT NO: " + legacy.accountNumber);
  }
  return lines;
}

/** The PDF fonts have no ₦ or ₹, so those currencies go by their code. */
export function pdfSymbol(currency?: string): string {
  const s = getCurrencySymbol(currency);
  return /^[\x20-\xff€]+$/.test(s) && s !== "€" ? s : currency || s;
}
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** 2026-12-31 as 31 December 2026. Anything else stays as it is. */
export function longDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value;
  const d = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
}

/** Puts the logo inside a box without stretching it. Returns its height. */
export async function placeLogo(
  doc: jsPDF,
  src: string | undefined,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
): Promise<number> {
  const data = await loadLogoAsDataURL(src);
  if (!data) return 0;
  try {
    const { width, height } = doc.getImageProperties(data);
    const scale = Math.min(maxW / width, maxH / height);
    doc.addImage(data, x, y, width * scale, height * scale);
    return height * scale;
  } catch {
    // A logo that cannot be read must not stop the document.
    return 0;
  }
}

const THEMES: Record<
  PdfTemplate,
  {
    accent: [number, number, number];
    band: boolean;
    head: [number, number, number] | false;
  }
> = {
  classic: { accent: [30, 58, 95], band: false, head: [30, 58, 95] },
  minimal: { accent: [180, 83, 9], band: false, head: false },
  bold: { accent: [17, 24, 39], band: true, head: [17, 24, 39] },
};
const INK: [number, number, number] = [31, 41, 55];
const SOFT: [number, number, number] = [75, 85, 99];
const LEFT = 15;
const BOTTOM = 20;

async function drawDocument(doc: jsPDF, data: InvoicePdfData): Promise<void> {
  const theme = THEMES[data.invoiceTemplate || "classic"];
  const type = resolveDocumentType(data);
  const company = data.companyData || {};
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const right = width - LEFT;
  const symbol = pdfSymbol(data.currency || company.currency);
  const money = (n: number) => `${symbol} ${formatNumber(cents(n), 2)}`;
  const font = (size: number, bold = false, color = INK) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const lines = (text: string, max: number): string[] =>
    doc.splitTextToSize(String(text), max);
  let y = 14;
  const room = (need: number) => {
    if (y + need <= height - BOTTOM) return;
    doc.addPage();
    y = 18;
  };

  // Who it is from, and what it is.
  const white: [number, number, number] = [255, 255, 255];
  const contact = [
    company.poBox ? `P.O. Box: ${company.poBox}` : "",
    company.contacts || "",
    company.email || "",
  ].filter(Boolean);
  const bandHeight = 40;
  if (theme.band) {
    doc.setFillColor(...theme.accent);
    doc.rect(0, 0, width, bandHeight, "F");
  }
  const logo = await placeLogo(doc, company.logo, LEFT, 10, 40, 22);
  let hy = logo && !theme.band ? 10 + logo + 7 : 17;
  const nameX = logo && theme.band ? LEFT + 45 : LEFT;
  font(15, true, theme.band ? white : INK);
  const nameLines = lines(company.name || " ", 105);
  doc.text(nameLines, nameX, hy);
  hy += nameLines.length * 6;
  font(9, false, theme.band ? white : SOFT);
  for (const c of contact) {
    const l = lines(c, 105);
    doc.text(l, nameX, hy);
    hy += l.length * 4.4;
  }
  font(20, true, theme.band ? white : theme.accent);
  doc.text(resolveDocumentTitle(data), right, 18, { align: "right" });
  y = theme.band ? Math.max(bandHeight, hy) + 10 : Math.max(hy, 26) + 3;
  if (!theme.band) {
    doc.setDrawColor(...theme.accent);
    doc.setLineWidth(theme.head ? 0.6 : 0.3);
    doc.line(LEFT, y, right, y);
    y += 9;
  }

  // Who it is for, next to the numbers and dates.
  const top = y;
  font(8, true, theme.accent);
  doc.text(recipientLabel(data), LEFT, y);
  y += 5.5;
  font(11, true);
  const nameRows = lines(data.customerName || "Customer", 90);
  doc.text(nameRows, LEFT, y);
  y += nameRows.length * 5;
  font(9.5, false, SOFT);
  for (const t of [data.customerAddress, data.customerPhone]) {
    if (!t) continue;
    const l = lines(t, 90);
    doc.text(l, LEFT, y);
    y += l.length * 4.6;
  }
  let my = top;
  const meta: Array<[string, string]> = [
    [numberLabel(data).replace(":", ""), data.invoiceNumber || "Draft"],
    ["Date", longDate(data.invoiceDate || "")],
    ["Due", longDate(data.dueDate || "")],
    ["Valid until", longDate(data.validUntil || "")],
    ["Terms", type === "receipt" ? "" : data.paymentTerms || ""],
  ];
  for (const [label, value] of meta) {
    if (!value) continue;
    font(9, false, SOFT);
    doc.text(label, right - 62, my);
    font(9, true);
    const l = lines(value, 40);
    doc.text(l, right, my, { align: "right" });
    my += Math.max(1, l.length) * 5.2;
  }
  y = Math.max(y, my) + 5;

  // The items.
  const items = data.invoiceItems || [];
  const incl = data.pricesIncludeTax ? " (incl. tax)" : "";
  autoTable(doc, {
    startY: y,
    margin: { left: LEFT, right: LEFT, bottom: BOTTOM },
    head: [
      [
        "#",
        "Description",
        data.quantityLabel || "Qty",
        `Unit price${incl}`,
        `Amount${incl}`,
      ],
    ],
    body: items.map((item, i) => {
      const qty = Number(item.qty) || 0;
      const price = Number(item.price) || 0;
      return [
        String(i + 1),
        item.desc || item.name || "",
        formatNumber(qty, Number.isInteger(qty) ? 0 : 2),
        formatNumber(price, 2),
        formatNumber(Number(item.total) || cents(qty * price), 2),
      ];
    }),
    theme: theme.head ? "striped" : "plain",
    styles: {
      font: "helvetica",
      fontSize: 9.5,
      cellPadding: 2.6,
      textColor: INK,
      overflow: "linebreak",
      valign: "middle",
    },
    headStyles: {
      fillColor: theme.head || [255, 255, 255],
      textColor: theme.head ? white : theme.accent,
      fontStyle: "bold",
      fontSize: 9,
    },
    didDrawCell: (c) => {
      if (theme.head || c.section !== "body") return;
      doc.setDrawColor(229, 231, 235);
      doc.setLineWidth(0.2);
      doc.line(
        c.cell.x,
        c.cell.y + c.cell.height,
        c.cell.x + c.cell.width,
        c.cell.y + c.cell.height,
      );
    },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: "auto" },
      2: { cellWidth: 25, halign: "center" },
      3: { cellWidth: 34, halign: "right" },
      4: { cellWidth: 36, halign: "right" },
    },
    didParseCell: (c) => {
      if (c.section === "head" && c.column.index > 2)
        c.cell.styles.halign = "right";
      if (c.section === "head" && c.column.index === 2)
        c.cell.styles.halign = "center";
    },
  });
  y = (doc as any).lastAutoTable.finalY + 7;

  // The sum, step by step, so that it can be checked.
  const rate = Math.max(0, Number(data.taxRate) || 0);
  const subtotal = cents(
    data.subtotal ??
      items.reduce(
        (sum, it) =>
          sum +
          (Number(it.total) ||
            cents((Number(it.qty) || 0) * (Number(it.price) || 0))),
        0,
      ),
  );
  const tax = cents(data.taxAmount ?? (subtotal * rate) / 100);
  const total = cents(
    data.totalDue ?? subtotal + tax - (Number(data.discount) || 0),
  );
  const paid = cents(Number(data.amountPaid) || 0);
  const sums: Array<[string, string, boolean]> = [];
  if (tax || data.discount) sums.push(["Subtotal", money(subtotal), false]);
  if (data.discount) sums.push(["Discount", `-${money(data.discount)}`, false]);
  if (tax) sums.push([rate ? `Tax ${rate}%` : "Tax", money(tax), false]);
  sums.push([type === "receipt" ? "Total paid" : "Total", money(total), true]);
  if (paid && type === "invoice") {
    sums.push(["Paid", money(paid), false]);
    sums.push(["Balance due", money(Math.max(0, total - paid)), true]);
  }
  room(sums.length * 7 + 12);
  for (const [label, value, strong] of sums) {
    if (strong) {
      doc.setDrawColor(...theme.accent);
      doc.setLineWidth(0.4);
      doc.line(right - 78, y - 4.6, right, y - 4.6);
    }
    font(strong ? 12 : 10, strong, strong ? theme.accent : INK);
    doc.text(label, right - 78, y);
    doc.text(value, right, y, { align: "right" });
    y += strong ? 8.5 : 6.5;
  }
  font(9, false, SOFT);
  const words = lines(amountInWords(total, data.currency || "KES"), width - 30);
  room(words.length * 4.6);
  doc.text(words, LEFT, y);
  y += words.length * 4.6 + 6;

  const block = (title: string, body: string[]) => {
    const text = body.flatMap((t) => lines(t, width - 30));
    if (!text.length) return;
    room(Math.min(40, 6 + text.length * 4.6));
    font(9, true, theme.accent);
    doc.text(title, LEFT, y);
    y += 5;
    font(9, false, SOFT);
    for (const t of text) {
      room(4.6);
      doc.text(t, LEFT, y);
      y += 4.6;
    }
    y += 4;
  };
  if (type !== "receipt")
    block("Payment details", buildBankLines(data.bankDetails, company as any));
  block(
    type === "receipt" ? "Payment" : "Notes",
    data.notes ? data.notes.split("\n") : [],
  );
  block(
    "Terms and conditions",
    data.termsConditions ? data.termsConditions.split("\n") : [],
  );
  if (type !== "receipt") {
    room(20);
    y += 10;
    doc.setDrawColor(156, 163, 175);
    doc.setLineWidth(0.2);
    doc.line(LEFT, y, LEFT + 65, y);
    font(8.5, false, SOFT);
    doc.text(
      `Authorised signature${company.name ? `, ${company.name}` : ""}`,
      LEFT,
      y + 4.5,
    );
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    if (data.stamp) {
      const grey = /void/i.test(data.stamp);
      doc.saveGraphicsState();
      doc.setGState(doc.GState({ opacity: 0.14 }));
      font(90, true, grey ? [107, 114, 128] : [5, 150, 105]);
      doc.text(data.stamp.toUpperCase(), width / 2, height / 2 + 20, {
        align: "center",
        angle: 30,
      });
      doc.restoreGraphicsState();
    }
    font(8, false, SOFT);
    doc.text(
      [company.name, `${numberLabel(data)} ${data.invoiceNumber || "Draft"}`]
        .filter(Boolean)
        .join("   "),
      LEFT,
      height - 9,
    );
    doc.text(`Page ${p} of ${pages}`, right, height - 9, { align: "right" });
  }
}

export interface BuiltPdf {
  blob: Blob;
  filename: string;
  title: string;
}

export const fileSafe = (s: string) => s.replace(/[^a-z0-9_-]+/gi, "_");

/** The PDF of an invoice, quotation or sales receipt. */
export async function buildInvoicePdf(data: InvoicePdfData): Promise<BuiltPdf> {
  const title = resolveDocumentTitle(data);
  const number = data.invoiceNumber || "draft";
  const doc = new jsPDF();
  doc.setProperties({
    title: `${title} ${number}`,
    subject: `${title} ${number}`,
    author: data.companyData?.name || "FuelPro",
    creator: "FuelPro",
  });
  await drawDocument(doc, data);
  return {
    blob: doc.output("blob"),
    filename: `${title}_${fileSafe(number)}_${fileSafe(data.customerName || "Customer")}.pdf`,
    title: `${title} ${number}`,
  };
}

/** Hand the file to the phone's share sheet, or download it. */
export async function outputPdf(
  pdf: BuiltPdf,
  action: "download" | "share",
): Promise<void> {
  if (action === "share" && navigator.share) {
    const file = new File([pdf.blob], pdf.filename, {
      type: "application/pdf",
    });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: pdf.title, files: [file] });
        return;
      } catch (e) {
        // Closing the share sheet is not a fault.
        if ((e as Error)?.name === "AbortError") return;
      }
    }
  }
  const url = URL.createObjectURL(pdf.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = pdf.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export interface CustomReceiptPdfData {
  receiptNumber: string;
  receiptDate: string;
  invoiceReference?: string;
  companyData?: InvoicePdfData["companyData"];
  companyTagline?: string;
  currency?: string;
  customerName: string;
  customerAddress?: string;
  subject?: string;
  items: Array<{
    id?: string;
    description: string;
    details?: string;
    quantity: number;
    rate: number;
  }>;
  taxEnabled: boolean;
  taxRate: number;
  subtotal?: number;
  taxAmount?: number;
  totalAmount?: number;
  amountReceivedWords?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  bankName?: string;
  branchName?: string;
  accountNumber?: string;
  issuedBy?: string;
  signatoryTitle?: string;
  receiptStampText?: string;
  notes?: string;
}

export function amountInWords(amount: number, currency: string): string {
  const small = [
    "Zero",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];
  const underThousand = (n: number): string => {
    const parts: string[] = [];
    if (n >= 100) {
      parts.push(small[Math.floor(n / 100)] + " Hundred");
      n %= 100;
    }
    if (n >= 20) {
      parts.push(
        tens[Math.floor(n / 10)] + (n % 10 ? " " + small[n % 10] : ""),
      );
    } else if (n > 0) parts.push(small[n]);
    return parts.join(" ");
  };
  // From cents: 9.999 is ten, not "nine and one hundred cents".
  const all = Math.round(Math.max(0, amount) * 100);
  const whole = Math.floor(all / 100);
  const cents = all % 100;
  const chunks = [
    { value: Math.floor(whole / 1_000_000_000), name: "Billion" },
    { value: Math.floor((whole % 1_000_000_000) / 1_000_000), name: "Million" },
    { value: Math.floor((whole % 1_000_000) / 1000), name: "Thousand" },
    { value: whole % 1000, name: "" },
  ];
  const words =
    chunks
      .filter((c) => c.value > 0)
      .map((c) => underThousand(c.value) + (c.name ? " " + c.name : ""))
      .join(" ") || "Zero";
  const currencyName: Record<string, string> = {
    KES: "Kenya Shillings",
    USD: "US Dollars",
    GBP: "Pounds",
    EUR: "Euros",
    UGX: "Ugandan Shillings",
    TZS: "Tanzanian Shillings",
  };
  const unit = currencyName[currency.toUpperCase()] || currency.toUpperCase();
  return (
    unit +
    " " +
    words +
    (cents ? " and " + underThousand(cents) + " Cents" : "") +
    " Only."
  );
}

function receiptDateLabel(value: string): string {
  if (!value) return "";
  const parsed = new Date(value + (value.length === 10 ? "T12:00:00" : ""));
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** The PDF of an official receipt. */
export async function buildReceiptPdf(
  data: CustomReceiptPdfData,
): Promise<BuiltPdf> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const company = data.companyData || {};
  const currency = data.currency || company.currency || "KES";
  const symbol = pdfSymbol(currency);
  const subtotal =
    data.subtotal ??
    data.items.reduce(
      (sum, item) =>
        sum +
        Math.max(0, Number(item.quantity) || 0) *
          Math.max(0, Number(item.rate) || 0),
      0,
    );
  const taxAmount = data.taxEnabled
    ? (data.taxAmount ??
      Math.round(
        ((subtotal * Math.max(0, Number(data.taxRate) || 0)) / 100 +
          Number.EPSILON) *
          100,
      ) / 100)
    : 0;
  const totalAmount =
    data.totalAmount ??
    Math.round((subtotal + taxAmount + Number.EPSILON) * 100) / 100;
  const money = (n: number) => symbol + " " + formatNumber(n, 2);
  const navy: [number, number, number] = [0, 75, 129];
  const pale: [number, number, number] = [239, 244, 250];
  let y = 14;
  const logo = await placeLogo(doc, company.logo, margin, 12, 38, 24);
  if (logo) y = 12 + logo + 2;
  doc.setTextColor(...navy);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(company.name || "Business Name", pageWidth - margin, 17, {
    align: "right",
    maxWidth: pageWidth - 70,
  });
  doc.setTextColor(55, 65, 81);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  let companyY = 23;
  for (const line of [
    data.companyTagline,
    company.poBox,
    company.contacts,
    company.email,
  ].filter(Boolean) as string[]) {
    doc.text(line, pageWidth - margin, companyY, {
      align: "right",
      maxWidth: pageWidth - 70,
    });
    companyY += 4.2;
  }
  y = Math.max(y + 2, companyY + 1, 37);
  doc.setDrawColor(...navy);
  doc.setLineWidth(0.8);
  doc.line(margin, y, pageWidth - margin, y);
  y += 9;
  doc.setFillColor(...pale);
  doc.rect(margin, y, pageWidth - margin * 2, 15, "F");
  doc.setFillColor(...navy);
  doc.rect(margin, y, 1.4, 15, "F");
  doc.setTextColor(17, 24, 39);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("OFFICIAL RECEIPT", margin + 5, y + 9.2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  const meta =
    "RECEIPT NO: " +
    (data.receiptNumber || "DRAFT") +
    "  |  DATE: " +
    receiptDateLabel(data.receiptDate) +
    (data.invoiceReference ? "  |  REF INVOICE: " + data.invoiceReference : "");
  doc.text(meta, pageWidth - margin - 3, y + 9.2, {
    align: "right",
    maxWidth: pageWidth - margin * 2 - 58,
  });
  y += 22;

  const recipientLines = [
    data.customerName || "Customer",
    data.customerAddress,
  ].filter(Boolean) as string[];
  const subjectLines = data.subject
    ? doc.splitTextToSize("RE: " + data.subject, pageWidth - margin * 2 - 10)
    : [];
  const customerBoxH = 13 + recipientLines.length * 5 + subjectLines.length * 4;
  doc.setDrawColor(220, 226, 235);
  doc.setFillColor(250, 251, 253);
  doc.roundedRect(
    margin,
    y,
    pageWidth - margin * 2,
    customerBoxH,
    1.5,
    1.5,
    "FD",
  );
  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.text("RECEIVED FROM:", margin + 4, y + 5.5);
  doc.setTextColor(17, 24, 39);
  doc.setFontSize(9);
  doc.text(recipientLines[0] || "", margin + 4, y + 11);
  let cy = y + 16;
  if (recipientLines[1]) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(recipientLines[1], margin + 4, cy);
    cy += 5;
  }
  if (subjectLines.length) {
    doc.setTextColor(...navy);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(subjectLines, margin + 4, cy);
  }
  y += customerBoxH + 5;

  const body = data.items.map((item, index) => [
    String(index + 1) + ".",
    [item.description, item.details].filter(Boolean).join("\n"),
    Number.isInteger(Number(item.quantity))
      ? formatNumber(item.quantity)
      : formatNumber(item.quantity, 2),
    money(item.rate),
    money(item.quantity * item.rate),
  ]);
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [
      [
        "S/NO",
        "DESCRIPTION & DETAILS",
        "QTY / DAYS",
        "RATE (" + currency + ")",
        "AMOUNT (" + currency + ")",
      ],
    ],
    body,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 2.4,
      textColor: [55, 65, 81],
      lineColor: [220, 226, 235],
      lineWidth: 0.15,
      overflow: "linebreak",
      valign: "middle",
    },
    headStyles: {
      fillColor: navy,
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.2,
      cellPadding: 2.6,
    },
    columnStyles: {
      0: { cellWidth: 13, halign: "center" },
      1: { cellWidth: "auto" },
      2: { cellWidth: 23, halign: "center" },
      3: { cellWidth: 31, halign: "right" },
      4: { cellWidth: 34, halign: "right" },
    },
  });
  y = (doc as any).lastAutoTable.finalY + 1;
  const totals = [{ label: "Sub Total", value: money(subtotal) }];
  if (data.taxEnabled)
    totals.push({
      label: String(Number(data.taxRate) || 0) + "% VAT",
      value: money(taxAmount),
    });
  totals.push({
    label: data.paymentStatus === "Paid in Full" ? "TOTAL PAID" : "TOTAL",
    value: money(totalAmount),
  });
  const labelX = pageWidth - margin - 57;
  const valueX = pageWidth - margin - 3;
  for (let i = 0; i < totals.length; i++) {
    const row = totals[i];
    const isGrand = i === totals.length - 1;
    const rowH = isGrand ? 16 : 9;
    if (isGrand) {
      doc.setFillColor(226, 232, 240);
      doc.rect(pageWidth - margin - 111, y, 111, rowH, "F");
      doc.setDrawColor(203, 213, 225);
      doc.line(pageWidth - margin - 111, y, pageWidth - margin, y);
    }
    doc.setTextColor(isGrand ? 17 : 71, isGrand ? 24 : 85, isGrand ? 39 : 105);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(isGrand ? 9.5 : 8.5);
    doc.text(row.label, labelX, y + (isGrand ? 6 : 5.8), { align: "right" });
    doc.text(row.value, valueX, y + (isGrand ? 6 : 5.8), { align: "right" });
    y += rowH;
  }
  y += 5;
  const paymentLines = [
    data.amountReceivedWords
      ? "Amount Received: " + data.amountReceivedWords
      : "Amount Received: " + amountInWords(totalAmount, currency),
    "Status: " + (data.paymentStatus || "Paid in Full"),
    data.paymentMethod
      ? "Payment Method / Reference: " + data.paymentMethod
      : "",
    data.bankName ? "Bank: " + data.bankName : "",
    data.branchName ? "Branch: " + data.branchName : "",
    data.accountNumber ? "Account No: " + data.accountNumber : "",
    data.notes ? "Notes: " + data.notes : "",
  ].filter(Boolean);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  // A long line takes two, and the box must grow with it.
  const paymentText = paymentLines.flatMap(
    (line) => doc.splitTextToSize(line, pageWidth - margin * 2 - 8) as string[],
  );
  const paymentHeight = 12 + paymentText.length * 3.4;
  if (y + paymentHeight + 43 > pageHeight - 20) {
    doc.addPage();
    y = 18;
  }
  doc.setDrawColor(220, 226, 235);
  doc.setFillColor(250, 251, 253);
  doc.roundedRect(
    margin,
    y,
    pageWidth - margin * 2,
    paymentHeight,
    1.5,
    1.5,
    "FD",
  );
  doc.setTextColor(...navy);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("PAYMENT SUMMARY:", margin + 4, y + 6);
  doc.setTextColor(55, 65, 81);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.text(paymentText, margin + 4, y + 12);
  y += paymentHeight + 10;

  const signatureY = Math.min(y + 2, pageHeight - 48);
  doc.setTextColor(...navy);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("ISSUED BY:", margin, signatureY);
  doc.text("OFFICIAL STAMP & RECEIPT:", pageWidth / 2 + 4, signatureY);
  doc.setTextColor(55, 65, 81);
  doc.setFontSize(8);
  doc.text(data.issuedBy || company.name || "", margin, signatureY + 8);
  doc.setDrawColor(100, 116, 139);
  doc.line(margin, signatureY + 19, margin + 75, signatureY + 19);
  doc.setFont("helvetica", "normal");
  doc.text(
    data.signatoryTitle || "Authorized Signatory",
    margin,
    signatureY + 24,
  );
  doc.text(
    "Date: " + receiptDateLabel(data.receiptDate),
    margin,
    signatureY + 29,
  );
  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([1, 1], 0);
  doc.roundedRect(
    pageWidth / 2 + 4,
    signatureY + 3,
    pageWidth / 2 - margin - 4,
    27,
    1.5,
    1.5,
    "S",
  );
  doc.setLineDashPattern([], 0);
  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text(
    data.receiptStampText || "OFFICIAL PAID STAMP HERE",
    pageWidth * 0.75,
    signatureY + 18,
    { align: "center", maxWidth: pageWidth / 2 - margin - 10 },
  );

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setDrawColor(220, 226, 235);
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);
    doc.setTextColor(100, 116, 139);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text(
      (company.name || "Business") +
        " — Official Receipt " +
        (data.receiptNumber || "DRAFT"),
      margin,
      pageHeight - 7,
    );
    doc.text(
      "Page " + page + " of " + pageCount,
      pageWidth - margin,
      pageHeight - 7,
      { align: "right" },
    );
  }
  doc.setProperties({
    title: "OFFICIAL RECEIPT " + (data.receiptNumber || "DRAFT"),
    subject: "Receipt " + (data.receiptNumber || ""),
    author: company.name || "FuelPro",
    creator: "FuelPro Custom Receipt Builder",
  });
  const number = data.receiptNumber || "draft";
  return {
    blob: doc.output("blob"),
    filename: `RECEIPT_${fileSafe(number)}_${fileSafe(data.customerName || "Customer")}.pdf`,
    title: `Official receipt ${number}`,
  };
}

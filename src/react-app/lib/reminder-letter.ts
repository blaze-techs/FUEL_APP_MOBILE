/**
 * The reminder letter and how to pay. The same words go into the message, the
 * preview and every file, and only lines that say something are in it.
 */
import type { BuiltPdf } from "@/react-app/lib/invoice-pdf";
import type { PortalPaymentMethod } from "@/react-app/lib/customer-portal-service";

/** Station-scoped. Stays the same for every letter until it is changed. */
export const PAY_KEY = "payment_details";

export interface PayDetails {
  till: string;
  paybill: string;
  payAccount: string;
  bank: string;
  acName: string;
  acNo: string;
  manager: string;
}
export const NO_PAY: PayDetails = {
  till: "",
  paybill: "",
  payAccount: "",
  bank: "",
  acName: "",
  acNo: "",
  manager: "",
};

/**
 * What was saved as it is. Before the first time, each empty field takes the
 * first value known from the other places, in their order.
 */
export function payDetails(
  saved: Partial<PayDetails> | null | undefined,
  others: Array<Partial<PayDetails> | null | undefined>,
): PayDetails {
  const clean = (v: unknown) => String(v ?? "").trim();
  const out = { ...NO_PAY };
  for (const k of Object.keys(NO_PAY) as Array<keyof PayDetails>)
    out[k] = saved
      ? clean(saved[k])
      : clean(others.find((o) => clean(o?.[k]))?.[k]);
  return out;
}

export const canBePaid = (p: PayDetails) => !!(p.till || p.paybill || p.acNo);

/** The lines that tell how to pay. */
export function payLines(p: PayDetails): string[] {
  const out: string[] = [];
  if (p.till) out.push("M-PESA Buy Goods", `Till number: ${p.till}`);
  if (p.paybill)
    out.push(
      ...(out.length ? [""] : []),
      "M-PESA Paybill",
      `Business number: ${p.paybill}`,
      ...(p.payAccount ? [`Account: ${p.payAccount}`] : []),
    );
  if (p.bank || p.acNo)
    out.push(
      ...(out.length ? [""] : []),
      "Bank transfer",
      ...(p.bank ? [`Bank: ${p.bank}`] : []),
      ...(p.acName ? [`A/C Name: ${p.acName}`] : []),
      ...(p.acNo ? [`A/C No.: ${p.acNo}`] : []),
    );
  return out;
}

/** The same numbers on the pages of customers, when Settings has none. */
export const payMethods = (p: PayDetails): PortalPaymentMethod[] => [
  ...(p.till
    ? [{ kind: "till" as const, label: "M-PESA Buy Goods", number: p.till }]
    : []),
  ...(p.paybill
    ? [
        {
          kind: "paybill" as const,
          label: "M-PESA Paybill",
          number: p.paybill,
          accountRef: p.payAccount || undefined,
        },
      ]
    : []),
  ...(p.acNo
    ? [
        {
          kind: "bank" as const,
          label: p.bank || "Bank",
          number: p.acNo,
          accountRef: p.acName || undefined,
        },
      ]
    : []),
];

export interface LetterFacts {
  name: string;
  /** As it is to be read: "KES 1,200.00". */
  amount: string;
  pay: PayDetails;
  station: string;
  contacts?: string;
  poBox?: string;
  email?: string;
  logo?: string;
  /** The customer's own page. */
  page?: string;
  today?: Date;
}

const opening = (l: LetterFacts) =>
  `This is a gentle reminder that ${l.amount} for fuel supplied remains unpaid.`;
const CLOSING = "Please send us the confirmation after you pay. Thank you.";

export function letterText(l: LetterFacts): string {
  const how = payLines(l.pay);
  return [
    `Dear ${l.name},`,
    "",
    opening(l),
    ...(how.length ? ["", "You can pay by:", ...how] : []),
    ...(l.page ? ["", `Your account and statement: ${l.page}`] : []),
    "",
    CLOSING,
    "",
    ...(l.pay.manager ? [l.pay.manager] : []),
    l.station,
    ...(l.contacts ? [l.contacts] : []),
  ].join("\n");
}

export async function buildReminderPdf(l: LetterFacts): Promise<BuiltPdf> {
  const [{ default: jsPDF }, { placeLogo }] = await Promise.all([
    import("jspdf"),
    import("@/react-app/lib/document-logo"),
  ]);
  // The fonts inside a PDF know Latin letters only.
  const latin = (s: string) => s.replace(/[^\x20-\xFF]/g, "").trim();
  const doc = new jsPDF();
  const width = doc.internal.pageSize.getWidth();
  const left = 20;
  await placeLogo(doc, l.logo, width - 65, 14, 45, 26, "right");
  doc.setTextColor(26, 58, 95).setFont("helvetica", "bold").setFontSize(17);
  doc.text(latin(l.station), left, 22, { maxWidth: width - 95 });
  let y = 22 + doc.splitTextToSize(latin(l.station), width - 95).length * 7;
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(70, 70, 70);
  for (const line of [
    l.poBox && `P.O. Box ${l.poBox.replace(/^p\.?\s?o\.?\s?box\s*/i, "")}`,
    l.contacts,
    l.email,
  ])
    if (line) {
      doc.text(latin(line), left, y, { maxWidth: width - 95 });
      y += 5;
    }
  y = Math.max(y + 2, 44);
  doc
    .setDrawColor(26, 58, 95)
    .setLineWidth(0.6)
    .line(left, y, width - left, y);
  y += 11;
  doc.setTextColor(25, 25, 25).setFontSize(11);
  const day = (l.today ?? new Date()).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  doc.text(day, left, y);
  y += 11;
  doc.setFont("helvetica", "bold").setFontSize(13);
  doc.text("Payment reminder", left, y);
  y += 10;
  doc.setFont("helvetica", "normal").setFontSize(11);
  const write = (text: string, gap = 4) => {
    const rows = doc.splitTextToSize(latin(text), width - 2 * left);
    doc.text(rows, left, y);
    y += rows.length * 5.6 + gap;
  };
  write(`Dear ${l.name},`);
  write(opening(l));
  const how = payLines(l.pay);
  if (how.length) {
    write("You can pay by:", 1);
    const height = how.length * 5.6 + 7;
    doc
      .setFillColor(243, 246, 250)
      .roundedRect(left, y - 1, width - 2 * left, height, 2, 2, "F");
    y += 6;
    for (const line of how) {
      const title = line && !line.includes(":");
      doc.setFont("helvetica", title ? "bold" : "normal");
      doc.text(latin(line) || " ", left + 5, y);
      y += 5.6;
    }
    doc.setFont("helvetica", "normal");
    y += 7;
  }
  if (l.page) write(`Your account and statement: ${l.page}`);
  write(CLOSING, 10);
  write("Yours faithfully,", 12);
  doc
    .setLineWidth(0.3)
    .setDrawColor(120, 120, 120)
    .line(left, y, left + 60, y);
  y += 6;
  if (l.pay.manager) write(l.pay.manager, 0);
  write(l.station, 0);
  const title = `Payment reminder to ${l.name}`;
  doc.setProperties({ title, author: l.station });
  return {
    blob: doc.output("blob"),
    filename: `Payment_reminder_${l.name.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "") || "customer"}.pdf`,
    title,
  };
}

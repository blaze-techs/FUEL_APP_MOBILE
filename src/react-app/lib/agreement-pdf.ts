/** An agreement as a paper to send, print and sign. */
import { placeLogo, stationLogo } from "@/react-app/lib/document-logo";
import {
  AGREEMENT_KINDS,
  type Agreement,
} from "@/react-app/lib/agreements-service";
import { fileSafe, type BuiltPdf } from "@/react-app/lib/invoice-pdf";
import { formatNumber } from "@/react-app/utils/formatUtils";

const day = (d: string | null | undefined) =>
  d
    ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(
        "en-GB",
        { day: "numeric", month: "long", year: "numeric" },
      )
    : "";
export const amountText = (a: Partial<Agreement>, currency: string) =>
  a.value
    ? `${a.currency || currency} ${formatNumber(a.value, 2)}${
        a.valuePer && a.valuePer !== "once" ? ` a ${a.valuePer}` : ""
      }`
    : "";

export async function agreementPdf(
  a: Agreement,
  station: { name: string; address?: string; phone?: string; currency: string },
): Promise<BuiltPdf> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const w = pdf.internal.pageSize.getWidth();
  const bottom = pdf.internal.pageSize.getHeight() - 20;
  let y = 24;
  const logo = await placeLogo(pdf, stationLogo(), 22, 14, 45, 22);
  if (logo) y = 14 + logo + 12;
  const room = (need: number) => {
    if (y + need <= bottom) return;
    pdf.addPage();
    y = 22;
  };
  const write = (text: string, size = 11, bold = false, gap = 2) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    const step = size * 0.48;
    for (const line of pdf.splitTextToSize(text, w - 44) as string[]) {
      room(step);
      pdf.text(line, 22, y);
      y += step;
    }
    y += gap;
  };
  write(a.title, 18, true, 4);
  if (a.reference) write(`No. ${a.reference}`, 10);
  write(
    `Between ${station.name}${station.address ? `, ${station.address}` : ""}, and ${a.clientName}${a.clientPhone ? `, ${a.clientPhone}` : ""}.`,
    11,
    false,
    5,
  );
  for (const [k, v] of [
    ["Kind", a.kind ? AGREEMENT_KINDS[a.kind] : ""],
    ["From", day(a.startDate)],
    ["Until", day(a.endDate)],
    ["Amount", amountText(a, station.currency)],
    ["Payment", a.paymentTerms],
    ["Notice", a.noticeDays ? `${a.noticeDays} days` : ""],
    ["Renewal", a.renews ? "Goes on by itself until one side ends it" : ""],
  ] as const)
    if (v) write(`${k}: ${v}`, 11, false, 1);
  y += 4;
  if (a.terms) {
    write("Terms", 13, true);
    for (const p of a.terms.split("\n")) write(p || " ", 11, false, 1.5);
  }
  room(52);
  y += 14;
  const half = (w - 54) / 2;
  const line = (x: number, who: string, signed: boolean) => {
    if (signed && a.signature)
      pdf.addImage(a.signature, "PNG", x, y - 16, half * 0.8, half * 0.3);
    pdf.line(x, y, x + half, y);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.text(pdf.splitTextToSize(who, half), x, y + 5);
  };
  line(22, `For ${station.name}`, false);
  line(
    32 + half,
    `${a.signerName || a.clientName}${a.status === "signed" && a.signedAt ? `, ${day(a.signedAt)}` : ""}`,
    a.status === "signed",
  );
  return {
    blob: pdf.output("blob"),
    filename: `${fileSafe(a.title || "Agreement")}.pdf`,
    title: a.title,
  };
}

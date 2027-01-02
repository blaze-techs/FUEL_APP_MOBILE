import {
  METHOD_NAMES,
  paidBy,
  type SalePayment,
} from "@/react-app/lib/sale-payments";
import { useEffect, useState, type CSSProperties, type Ref } from "react";
import QRCode from "qrcode";
import { useDocumentLogo } from "@/react-app/hooks/useDocumentLogo";
import { fitInside } from "@/react-app/lib/document-logo";
import { isFiscal, saleReceiptSums } from "@/react-app/lib/pos-receipt";
import { formatNumber } from "@/react-app/utils/formatUtils";

interface Line {
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  litres?: number;
  vatCategory: "A" | "B" | "E";
  hsCode?: string;
}
export interface PrintedSale {
  items: Line[];
  total: number;
  totalVat: number;
  vatE: number;
  paymentMethod: string;
  payments?: SalePayment[];
  customerName?: string;
  customerPin?: string;
  timestamp: string;
  invoiceNumber: string;
  cashier: string;
  cuInvoiceNo?: string;
  cuSignature?: string;
  fiscal?: boolean;
  qrCodeData?: string;
}
export interface ReceiptBusiness {
  name: string;
  logo?: string;
  address?: string;
  town?: string;
  county?: string;
  phone?: string;
  email?: string;
  pin?: string;
  vatRegNo?: string;
  etrSerialNo?: string;
  cuSerialNo?: string;
}

// Written on the elements themselves, because the paper has none of the
// app's classes. 72 mm is what a receipt printer can use of its 80 mm roll;
// on a bigger sheet the receipt stays this wide, in the middle.
const PAPER: CSSProperties = {
  width: "72mm",
  maxWidth: "100%",
  margin: "0 auto",
  background: "#fff",
  color: "#000",
  font: "11px/1.35 Arial, Helvetica, sans-serif",
};
const RULE: CSSProperties = { borderTop: "1px dashed #555", margin: "6px 0" };
const ROW: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
};
const SMALL: CSSProperties = { fontSize: 10, margin: 0 };

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div style={ROW}>
      <span style={{ color: "#000" }}>{k}</span>
      <span
        style={{ color: "#000", textAlign: "right", overflowWrap: "anywhere" }}
      >
        {v}
      </span>
    </div>
  );
}

export default function PosReceipt({
  sale,
  business,
  kenya,
  vatPercent,
  symbol,
  when,
  paper,
}: {
  sale: PrintedSale;
  business: ReceiptBusiness;
  kenya: boolean;
  vatPercent: string;
  symbol: string;
  when: string;
  paper: Ref<HTMLDivElement>;
}) {
  const logo = useDocumentLogo(business.logo);
  const size = logo?.width ? fitInside(logo.width, logo.height, 150, 62) : null;
  const fiscal = isFiscal(sale);
  const sums = saleReceiptSums(sale);
  const money = (n: number) => `${symbol} ${formatNumber(n, 2)}`;
  const [code, setCode] = useState("");
  useEffect(() => {
    let on = true;
    setCode("");
    if (fiscal && sale.qrCodeData)
      QRCode.toDataURL(sale.qrCodeData, { width: 240, margin: 1 })
        .then((u) => on && setCode(u))
        .catch(() => {});
    return () => {
      on = false;
    };
  }, [fiscal, sale.qrCodeData]);

  return (
    <div ref={paper} style={PAPER}>
      <div style={{ textAlign: "center" }}>
        {logo && (
          <img
            src={logo.url}
            alt="Logo"
            style={{
              display: "block",
              margin: "0 auto 5px",
              maxWidth: 150,
              maxHeight: 62,
              ...(size && { width: size.w, height: size.h }),
            }}
          />
        )}
        <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.2 }}>
          {business.name}
        </div>
        {[
          business.address,
          [business.town, business.county].filter(Boolean).join(", "),
          business.phone && `Tel: ${business.phone}`,
          business.email,
          business.pin && `${kenya ? "PIN" : "Tax ID"}: ${business.pin}`,
          business.vatRegNo && `VAT no.: ${business.vatRegNo}`,
        ]
          .filter(Boolean)
          .map((t) => (
            <p key={t} style={SMALL}>
              {t}
            </p>
          ))}
        <div
          style={{
            border: "1px solid #000",
            fontWeight: 700,
            letterSpacing: 1,
            margin: "7px 0 6px",
            padding: "2px 0",
          }}
        >
          {fiscal ? "TAX INVOICE" : "SALES RECEIPT"}
        </div>
      </div>
      <Row k="Receipt no." v={sale.invoiceNumber} />
      <Row k="Date" v={when} />
      <Row k="Served by" v={sale.cashier} />
      <Row k="Paid by" v={paidBy(sale)} />
      {sale.customerName && <Row k="Customer" v={sale.customerName} />}
      {sale.customerPin && (
        <Row k={kenya ? "Buyer PIN" : "Buyer tax ID"} v={sale.customerPin} />
      )}
      <div style={RULE} />
      {sale.items.map((i, n) => (
        <div key={n} style={{ marginBottom: 4 }}>
          <div style={{ ...ROW, fontWeight: 700 }}>
            <span style={{ color: "#000" }}>{i.name}</span>
            <span style={{ color: "#000", whiteSpace: "nowrap" }}>
              {money(i.total)}
            </span>
          </div>
          <p style={SMALL}>
            {i.litres
              ? `${formatNumber(i.litres, 2)} L x ${money(i.unitPrice)}`
              : `${i.quantity} x ${money(i.unitPrice)}`}
            {i.vatCategory === "E"
              ? ", no VAT"
              : i.vatCategory === "B"
                ? ", VAT 0%"
                : ""}
          </p>
        </div>
      ))}
      <div style={RULE} />
      <Row k="Before VAT" v={money(sums.net)} />
      <Row
        k={`VAT ${Number(vatPercent)}%${
          sums.taxed < sums.net ? ` on ${formatNumber(sums.taxed, 2)}` : ""
        }`}
        v={money(sums.vat)}
      />
      <div
        style={{
          ...ROW,
          borderTop: "2px solid #000",
          borderBottom: "2px solid #000",
          fontSize: 16,
          fontWeight: 700,
          margin: "5px 0",
          padding: "4px 0",
        }}
      >
        <span style={{ color: "#000" }}>TOTAL</span>
        <span style={{ color: "#000" }}>{money(sale.total)}</span>
      </div>
      {sale.payments?.map((p, n) => (
        <div key={n}>
          <Row
            k={`${METHOD_NAMES[p.method]}${p.last4 ? ` ****${p.last4}` : ""}${p.reference ? ` ${p.reference}` : ""}`}
            v={money(p.given ?? p.amount)}
          />
          {!!p.change && <Row k="Change" v={money(p.change)} />}
        </div>
      ))}
      {fiscal && (
        <div style={{ textAlign: "center" }}>
          {kenya && business.cuSerialNo && (
            <p style={SMALL}>Control unit: {business.cuSerialNo}</p>
          )}
          {sale.cuInvoiceNo && (
            <p style={{ ...SMALL, overflowWrap: "anywhere" }}>
              Internal data: {sale.cuInvoiceNo}
            </p>
          )}
          <p style={{ ...SMALL, overflowWrap: "anywhere" }}>
            Receipt signature: {sale.cuSignature}
          </p>
          {code && (
            <img
              src={code}
              alt="Check this invoice at KRA"
              style={{
                display: "block",
                width: 96,
                height: 96,
                margin: "4px auto 0",
              }}
            />
          )}
        </div>
      )}
      <div style={{ textAlign: "center", marginTop: 6 }}>
        <p style={{ margin: 0, fontWeight: 700 }}>
          Thank you for your business!
        </p>
        {kenya && !fiscal && (
          <p style={SMALL}>This is not a KRA eTIMS tax invoice.</p>
        )}
      </div>
    </div>
  );
}

/**
 * What a partner page shows, from the station's records as they are now. The
 * server runs it each time the page is opened; the main app uses it to show
 * what a partner will see. Imports are relative and end in `.js` for the server.
 */
import { creditBalance } from "./record-fields.js";
import { statementSheets } from "./delivery-ledger.js";
import { sameName } from "./names.js";

type Row = Record<string, any>;
export interface PartnerSection {
  key: string;
  title: string;
  rows?: Array<{ label: string; value: string | number }>;
  columns?: string[];
  data?: Array<Array<string | number>>;
}
/** The station's records, by their usual names. */
export interface PartnerBooks {
  compact?: Row;
  credit_accounts?: unknown;
  credit_transactions?: unknown;
  suppliers_data?: unknown;
  purchase_orders?: unknown;
  fleet_cards?: unknown;
  fleet_card_usage?: unknown;
  loyalty_customers?: unknown;
  comm_contacts?: unknown;
  comm_messages?: unknown;
  customer_complaints?: unknown;
  mini_site_config?: unknown;
  station?: Row;
}
export const PARTNER_KEYS = [
  "credit_accounts",
  "credit_transactions",
  "suppliers_data",
  "purchase_orders",
  "fleet_cards",
  "fleet_card_usage",
  "loyalty_customers",
  "comm_contacts",
  "comm_messages",
  "customer_complaints",
  "mini_site_config",
] as const;

const list = (v: unknown): Row[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
const text = (...v: unknown[]) => {
  for (const x of v) {
    if (typeof x === "string" && x.trim()) return x.trim();
    if (typeof x === "number") return String(x);
  }
  return "";
};
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const newest = (rows: Row[], of: (r: Row) => string) =>
  [...rows].sort((a, b) => of(b).localeCompare(of(a)));
const facts = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([label, value]) => ({ label, value: value as string | number }));
const invoiceOf = ([id, v]: [string, Row]) => ({
  id: text(v.invoiceNumber, v.number, id),
  customer: text(v.customerName, v.customer?.name),
  date: text(v.date, v.createdAt).slice(0, 10),
  total: num(v.totalAmount ?? v.total),
  status: text(v.status) || (v.paid ? "paid" : "unpaid"),
});

export interface PartnerView {
  /** Their name as it is now, or "" when the record is gone. */
  name: string;
  phone?: string;
  email?: string;
  /** What they owe the station, or the station owes them. */
  balance?: number;
  sections: PartnerSection[];
}

export function partnerView(
  kind: string,
  id: string,
  b: PartnerBooks,
): PartnerView {
  const compact = b.compact || {};
  const invoices = Object.entries((compact.invoices || {}) as Row).filter(
    ([, v]) => v && typeof v === "object",
  ) as Array<[string, Row]>;
  const none: PartnerView = { name: "", sections: [] };

  if (kind === "customer") {
    const a = list(b.credit_accounts).find((x) => x.id === id);
    if (!a) return none;
    const name = text(a.customerName, a.name);
    const mine = (n: unknown) =>
      [name, ...(Array.isArray(a.otherNames) ? a.otherNames : [])].some((x) =>
        sameName("customer", x, n),
      );
    const sheets = statementSheets(compact).filter((s) => mine(s.name));
    const sheetDebt = sheets.reduce((n, s) => n + s.sheet.totals.balanceDue, 0);
    const balance = creditBalance(a) + sheetDebt;
    const limit = num(a.creditLimit);
    const own = invoices.map(invoiceOf).filter((i) => mine(i.customer));
    return {
      name,
      phone: text(a.phone),
      email: text(a.email),
      balance,
      sections: [
        {
          key: "overview",
          title: "Your account",
          rows: facts({
            "You owe": balance,
            "Credit limit": limit || undefined,
            "Still available": limit ? Math.max(0, limit - balance) : undefined,
            Status: text(a.status) || "active",
            "Days to pay": num(a.paymentTerms) || undefined,
            "Last payment": text(a.lastPayment),
          }),
        },
        {
          key: "statement",
          title: "What was taken and paid",
          columns: ["Date", "Type", "Amount", "Details"],
          data: newest(
            list(b.credit_transactions).filter((x) => x.accountId === id),
            (x) => text(x.date, x.createdAt),
          )
            .slice(0, 100)
            .map((x) => [
              text(x.date, x.createdAt).slice(0, 10),
              text(x.type),
              num(x.amount),
              text(x.description),
            ]),
        },
        {
          key: "fuel",
          title: "Fuel statement",
          columns: ["Date", "Vehicle", "Fuel", "Litres", "Amount", "Balance"],
          data: sheets
            .flatMap((s) => s.sheet.rows as Row[])
            .slice(-100)
            .reverse()
            .map((r) => [
              text(r.date).slice(0, 10),
              text(r.reg),
              text(r.fuel),
              num(r.litres),
              num(r.amount),
              num(r.debt),
            ]),
        },
        {
          key: "invoices",
          title: "Invoices",
          columns: ["Invoice", "Date", "Amount", "Status"],
          data: newest(own, (i) => i.date)
            .slice(0, 60)
            .map((i) => [i.id, i.date, i.total, i.status]),
        },
      ],
    };
  }

  if (kind === "fleet-customer" || kind === "driver") {
    const c = list(b.fleet_cards).find((x) => x.id === id);
    if (!c) return none;
    const use = newest(
      list(b.fleet_card_usage).filter((x) => x.cardId === id),
      (x) => text(x.date),
    );
    return {
      name:
        kind === "driver"
          ? text(c.driver, c.cardNumber)
          : text(c.accountName, c.cardNumber),
      phone: text(c.phone),
      sections: [
        {
          key: "card",
          title: "Fuel card",
          rows: facts({
            Card: text(c.cardNumber),
            Vehicle: text(c.plate),
            Driver: text(c.driver),
            Fuel: text(c.fuelProduct) || "All fuels",
            "Most litres at once": num(c.txnLimitLitres) || undefined,
            "Most spending a day": num(c.dailyLimitAmount) || undefined,
            Status: text(c.status) || "active",
            "Litres so far": use.reduce((n, x) => n + num(x.litres), 0),
          }),
        },
        {
          key: "use",
          title: "Fuel taken",
          columns: ["Date", "Fuel", "Litres", "Amount"],
          data: use
            .slice(0, 100)
            .map((x) => [
              text(x.date).slice(0, 10),
              text(x.fuelType),
              num(x.litres),
              num(x.amount),
            ]),
        },
      ],
    };
  }

  if (kind === "supplier") {
    const s = list(b.suppliers_data).find((x) => x.id === id);
    if (!s) return none;
    const orders = list(b.purchase_orders).filter(
      (x) =>
        x.supplierId === id ||
        sameName("supplier", text(x.supplierName, x.supplier), text(s.name)),
    );
    return {
      name: text(s.name),
      phone: text(s.phone),
      email: text(s.email),
      sections: [
        {
          key: "supplier",
          title: "Your account",
          rows: facts({
            "The station owes you": num(s.currentBalance),
            Contact: text(s.contactPerson),
            Phone: text(s.phone),
            Email: text(s.email),
            Status: text(s.status) || "active",
            Fuels: Array.isArray(s.fuelTypes) ? s.fuelTypes.join(", ") : "",
          }),
        },
        {
          key: "orders",
          title: "Orders and deliveries",
          columns: ["Date", "Fuel", "Litres", "Price", "Amount", "Status"],
          data: newest(orders, (x) => text(x.date, x.createdAt))
            .slice(0, 100)
            .map((x) => {
              const litres = num(x.liters ?? x.litres ?? x.quantity);
              const rate = num(x.pricePerLiter ?? x.pricePerLitre);
              return [
                text(x.actualDate, x.date, x.createdAt).slice(0, 10),
                text(x.fuelType),
                litres,
                rate,
                num(x.totalAmount ?? x.total ?? x.amount) || litres * rate,
                text(x.status),
              ];
            }),
        },
      ],
    };
  }

  if (kind === "invoice") {
    const hit = invoices.find(([k]) => k === id);
    if (!hit) return none;
    const i = invoiceOf(hit);
    return {
      name: i.customer || i.id,
      phone: text(hit[1].customer?.phone),
      balance: i.status === "paid" ? 0 : i.total,
      sections: [
        {
          key: "invoice",
          title: `Invoice ${i.id}`,
          rows: facts({
            Customer: i.customer,
            Date: i.date,
            Total: i.total,
            Status: i.status,
          }),
        },
        {
          key: "items",
          title: "What it is for",
          columns: ["Description", "Quantity", "Price", "Amount"],
          data: list(hit[1].items).map((x) => {
            const q = num(x.quantity ?? x.qty);
            const p = num(x.rate ?? x.unitPrice ?? x.price);
            return [
              text(x.description, x.desc, x.name) || "Item",
              q,
              p,
              num(x.total ?? x.amount) || q * p,
            ];
          }),
        },
      ],
    };
  }

  if (kind === "communication") {
    const c = list(b.comm_contacts).find((x) => x.id === id);
    if (!c) return none;
    return {
      name: text(c.name),
      phone: text(c.phone),
      email: text(c.email),
      sections: [
        {
          key: "contact",
          title: "What the station knows",
          rows: facts({
            Name: text(c.name),
            Company: text(c.company),
            Phone: text(c.phone),
            Email: text(c.email),
          }),
        },
        {
          key: "messages",
          title: "Messages",
          columns: ["Date", "Type", "Status", "Message"],
          data: newest(
            list(b.comm_messages).filter((x) => x.contactId === id),
            (x) => text(x.timestamp),
          )
            .slice(0, 60)
            .map((x) => [
              text(x.timestamp).slice(0, 10),
              text(x.type),
              text(x.status),
              text(x.content, x.subject),
            ]),
        },
      ],
    };
  }

  if (kind === "support") {
    const c = list(b.customer_complaints).find((x) => x.id === id);
    if (!c) return none;
    return {
      name: text(c.customer) || "Customer",
      sections: [
        {
          key: "case",
          title: "Your question",
          rows: facts({
            About: text(c.subject),
            Opened: text(c.date).slice(0, 10),
            "How serious": text(c.severity),
            Status: c.resolved ? "Solved" : "Open",
            Answer: text(c.resolution, c.answer),
          }),
        },
      ],
    };
  }

  if (kind === "loyalty") {
    const c = list(b.loyalty_customers).find((x) => x.id === id);
    if (!c) return none;
    return {
      name: text(c.name),
      phone: text(c.phone),
      email: text(c.email),
      sections: [
        {
          key: "points",
          title: "Your points",
          rows: facts({
            Points: num(c.loyaltyPoints),
            Level: text(c.tier),
            "Bought so far": num(c.totalSpent) || undefined,
          }),
        },
      ],
    };
  }

  if (kind === "service") {
    const c = (b.mini_site_config || {}) as Row;
    const s = b.station || {};
    return {
      name: text(s.name) || "Station services",
      sections: [
        {
          key: "services",
          title: "Services",
          columns: ["Service", "Details"],
          data: list(c.services).map((x) => [
            text(x.title),
            text(x.description),
          ]),
        },
        {
          key: "hours",
          title: "Opening hours",
          columns: ["Day", "Hours"],
          data: list(c.hours).map((h) => [
            text(h.day),
            h.closed ? "Closed" : `${text(h.open)} to ${text(h.close)}`,
          ]),
        },
        {
          key: "contact",
          title: "Where to find us",
          rows: facts({
            Address: text(c.address, s.location),
            Phone: text(c.phone, s.phone),
            Email: text(c.email, s.email),
          }),
        },
      ],
    };
  }
  return none;
}

/** Without the parts that have nothing in them. */
export const filled = (s: PartnerSection[]) =>
  s.filter((x) => x.rows?.length || x.data?.length);

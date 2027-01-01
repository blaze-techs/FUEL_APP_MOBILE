/** Entries of a document as the records each tab keeps. Pure. */
import { getFuelCode, getFuelLabel } from "@/react-app/config/pricing";
import type { DeliveryRow } from "@/react-app/context/FuelContext";
import { recalculateLedger } from "@/react-app/lib/delivery-ledger";
import { clientOf, type IntakeItem } from "@/react-app/lib/document-intake";
import {
  classifyReading,
  type TankReading,
} from "@/react-app/lib/forecourt-features";
import { judgeTest } from "@/react-app/lib/fuel-quality";
import { fuelId } from "@/react-app/lib/tank-book";

const num = (v: string | undefined): number => Number(v) || 0;
const opt = (v: string | undefined): number | null =>
  v === undefined || v === "" ? null : Number(v);
let count = 0;
const uid = (prefix: string) =>
  `${prefix}_${Date.now()}_${(count += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Where the record came from, so it can be traced back. */
const from = (source: string) => `From ${source}`;

export const offloadOf = (i: IntakeItem, source: string) => ({
  id: uid("OFF"),
  date: i.fields.date,
  time: i.fields.time || "12:00",
  truckReg: i.fields.truck,
  driverName: i.fields.driver,
  fuelType: getFuelCode(i.fields.fuel) || i.fields.fuel,
  quantity: num(i.fields.quantity),
  rate: num(i.fields.rate),
  totalAmount:
    num(i.fields.total) || num(i.fields.quantity) * num(i.fields.rate),
  supplier: i.fields.supplier,
  invoiceNo: i.fields.invoiceNo || "",
  remarks: from(source),
});

export const expenseOf = (i: IntakeItem, stationId: string) => ({
  id: uid("exp"),
  date: i.fields.date,
  category: i.fields.category || "other",
  description: i.fields.description,
  amount: num(i.fields.amount),
  paymentMethod: i.fields.method || "Cash",
  reference: i.fields.reference || "",
  // Like one typed in: the owner approves it in Expense Tracker.
  approvedBy: "",
  status: "pending" as const,
  stationId,
  createdAt: new Date().toISOString(),
});

export const paymentOf = (i: IntakeItem, currency: string) => ({
  id: uid("doc"),
  transaction_ref: i.fields.receipt.toUpperCase(),
  receipt: i.fields.receipt.toUpperCase(),
  origin: "statement" as const,
  transaction_type: "M-PESA payment",
  amount: num(i.fields.amount),
  currency,
  sender_info: i.fields.payer || "",
  description: i.fields.details || "",
  status: "completed" as const,
  payment_method: "M-PESA",
  transaction_time: new Date(
    `${i.fields.date}T${i.fields.time || "12:00"}`,
  ).toISOString(),
  is_online: true,
  date: i.fields.date,
  time: i.fields.time || "",
});

const COLUMNS = [
  ["date", "Date"],
  ["reg", "Reg No"],
  ["fuel", "Fuel Type"],
  ["litres", "Litres"],
  ["amount", "Amount (KSh)"],
  ["name", "Name"],
  ["debt", "Balance/Debt (KSh)"],
].map(([key, label]) => ({ key, label, editable: true }));

/** Put the entry on the customer's statement, in order of date. */
export function withCustomerFuel(
  clients: Record<string, any>,
  i: IntakeItem,
): Record<string, any> {
  const f = i.fields;
  const pays = f.entry === "payment";
  const row: DeliveryRow = {
    _id: `dlv-${i.id}`,
    date: f.date,
    reg: pays ? "PAYMENT" : (f.reg || "").toUpperCase(),
    fuel: pays ? "" : getFuelLabel(f.fuel) || f.fuel || "",
    litres: pays ? 0 : num(f.litres),
    amount: pays ? -num(f.amount) : num(f.amount),
    name: f.driver || "",
    debt: 0,
  };
  const found = clientOf(clients, f.customer);
  const name = found?.[0] ?? f.customer.trim();
  // A customer known from an invoice has a phone here, but no sheet yet.
  const old = {
    columns: COLUMNS,
    rows: [],
    totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
    deliveredTo: name,
    year: Number(f.date.slice(0, 4)),
    ...found?.[1],
  };
  const rows = [...(old.rows || [])];
  let at = rows.length;
  while (at > 0 && String(rows[at - 1].date) > f.date) at -= 1;
  rows.splice(at, 0, row);
  return { ...clients, [name]: recalculateLedger({ ...old, rows }) };
}

export function readingOf(
  i: IntakeItem,
  /** Book stock now; only a reading of today can be compared with it. */
  book: number | undefined,
  today: string,
  source: string,
): TankReading {
  const expected = i.fields.date === today ? (book ?? 0) : 0;
  const water = opt(i.fields.water) ?? undefined;
  const measured = num(i.fields.litres);
  return {
    id: uid("tr"),
    fuelType: fuelId(i.fields.fuel),
    label: getFuelLabel(i.fields.fuel),
    date: new Date(
      `${i.fields.date}T${i.fields.time || "12:00"}`,
    ).toISOString(),
    measuredLevel: measured,
    temperature: opt(i.fields.temperature) ?? undefined,
    waterMm: water,
    expectedLevel: expected,
    ...classifyReading(measured, expected, water),
    source,
  };
}

export const supplierOf = (i: IntakeItem, source: string) => ({
  id: uid("sup"),
  name: i.fields.name,
  contactPerson: i.fields.contact || "",
  phone: i.fields.phone || "",
  email: i.fields.email || "",
  address: i.fields.address || "",
  fuelTypes: [],
  rating: 3,
  status: "active" as const,
  creditLimit: 0,
  currentBalance: 0,
  deliveryDays: "",
  notes: from(source),
  createdAt: new Date().toISOString(),
});

export const permitOf = (
  i: IntakeItem,
  source: string,
  file?: {
    path: string;
    url: string;
    name: string;
    type: string;
    size: number;
  },
) => {
  const now = new Date().toISOString();
  return {
    id: uid("comp"),
    name: i.fields.name,
    permitType: String(i.extra?.permitType || i.fields.name),
    issuer: i.fields.issuer || "",
    issueDate: i.fields.issued || "",
    expiryDate: i.fields.expires || "",
    reminderDays: 30,
    autoRenew: false,
    renewalPeriodMonths: 12,
    notes: [i.fields.reference ? `No. ${i.fields.reference}` : "", from(source)]
      .filter(Boolean)
      .join(". "),
    ...(file
      ? {
          filePath: file.path,
          fileUrl: file.url,
          fileName: file.name,
          mimeType: file.type,
          fileSize: file.size,
        }
      : {}),
    history: [],
    createdAt: now,
    updatedAt: now,
  };
};

/** The saved permit, now with the dates and the paper of its renewal. */
export const renewPermit = (old: any, fresh: ReturnType<typeof permitOf>) => ({
  ...old,
  issuer: fresh.issuer || old.issuer,
  issueDate: fresh.issueDate || old.issueDate,
  expiryDate: fresh.expiryDate,
  notes: fresh.notes,
  ...("filePath" in fresh && fresh.filePath
    ? {
        filePath: fresh.filePath,
        fileUrl: fresh.fileUrl,
        fileName: fresh.fileName,
        mimeType: fresh.mimeType,
        fileSize: fresh.fileSize,
      }
    : {}),
  renewalRequestedAt: undefined,
  autoRenewedFor: undefined,
  history: [
    ...(Array.isArray(old.history) ? old.history : []),
    {
      archivedAt: new Date().toISOString(),
      expiryDate: old.expiryDate,
      ...(old.fileName && { fileName: old.fileName }),
      note: "Renewed",
    },
  ],
  updatedAt: new Date().toISOString(),
});

export const agreementOf = (i: IntakeItem, source: string) => {
  const now = new Date().toISOString();
  return {
    id: uid("agr"),
    title: i.fields.title,
    clientName: i.fields.party || "",
    clientEmail: "",
    terms: from(source),
    startDate: i.fields.starts || null,
    endDate: i.fields.expires || null,
    // It came as a paper that is in force or was: not a draft of ours.
    status: "signed" as const,
    signerName: null,
    signedAt: i.fields.starts || null,
    sentAt: null,
    sentBy: null,
    reference: i.fields.reference || "",
    value: Number(i.fields.amount) || null,
    createdAt: now,
    updatedAt: now,
  };
};

export const employeeOf = (i: IntakeItem, n: number, source: string) => {
  const now = new Date().toISOString();
  const [first, ...rest] = i.fields.name.split(/\s+/);
  const salary = num(i.fields.salary);
  // A payroll sheet says more than the form shows: deductions, bank, PINs.
  const more = (i.extra?.employee || {}) as Record<string, any>;
  const less = (k: string) => num(String(more[k] ?? 0));
  return {
    ...more,
    id: Date.now() + n,
    first_name: first,
    last_name: rest.join(" "),
    employee_id:
      i.fields.employeeId ||
      `EMP-${Date.now().toString(36).toUpperCase()}-${n + 1}`,
    role: i.fields.role || "",
    phone: i.fields.phone || "",
    basic_salary: salary,
    sha_amount: less("sha_amount"),
    nssf_amount: less("nssf_amount"),
    advance_amount: less("advance_amount"),
    net_pay:
      less("net_pay") ||
      salary -
        less("sha_amount") -
        less("nssf_amount") -
        less("advance_amount"),
    notes: from(source),
    createdAt: now,
    updatedAt: now,
  };
};

export const testOf = (i: IntakeItem, code: string, source: string) => {
  const f = i.fields;
  const appearance = i.extra?.appearance;
  const test = {
    id: uid("qt"),
    date: f.date,
    fuelType: code || f.fuel,
    batchNumber: f.batch,
    supplier: f.supplier || "",
    density: opt(f.density),
    temperature: opt(f.temperature),
    waterContent: opt(f.water),
    sulfurContent: opt(f.sulphur),
    color: String(i.extra?.color || ""),
    flashPoint: opt(f.flash),
    appearance: (appearance === "hazy" || appearance === "cloudy"
      ? appearance
      : "clear") as "clear" | "hazy" | "cloudy",
    testedBy: f.testedBy || "",
    notes: from(source),
    verdict: (i.extra?.verdict ?? null) as "pass" | "fail" | null,
  };
  return { ...test, passed: judgeTest(test, f.fuel).passed };
};

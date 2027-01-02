/** A partner's page, from the station's records as they are at this moment. */
import {
  filled,
  partnerView,
  PARTNER_KEYS,
  type PartnerBooks,
} from "../../../react-app/lib/partner-sections.js";
import {
  waitMinutes,
  type ChangeRequest,
} from "../../../react-app/lib/change-kinds.js";
import {
  readStationRecord,
  readStationRows,
} from "./station-snapshot-for-grant.js";
import { payWays } from "../../../react-app/lib/pay-ways.js";

export interface PartnerDoc {
  token?: string;
  kind?: string;
  entityId?: string;
  entityName?: string;
  stationId?: string;
  stationName?: string;
  stationPhone?: string;
  stationEmail?: string;
  currencySymbol?: string;
  expiresAt?: string;
  [key: string]: unknown;
}

export async function livePartnerPage(
  doc: PartnerDoc,
  ownerId: string,
  stationId: string,
  url: string,
  key: string,
): Promise<Record<string, unknown> | null> {
  if (!ownerId || !stationId || !doc.kind) return null;
  const [rows, station] = await Promise.all([
    readStationRows(ownerId, stationId, url, key),
    readStationRecord(stationId, url, key),
  ]);
  const compact = (rows.get("__compact__") || {}) as Record<string, any>;
  const books: PartnerBooks = {
    ...Object.fromEntries(PARTNER_KEYS.map((k) => [k, rows.get(k)])),
    compact,
    station,
  };
  const view = partnerView(
    String(doc.kind),
    doc.kind === "service" ? stationId : String(doc.entityId || ""),
    books,
  );
  // The account was deleted: its old figures must not stay on a page.
  if (!view.name) return null;
  const company = (compact.companyData || {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const requests = [...rows.entries()]
    .filter(([k]) => k.startsWith("change_request_"))
    .map(([, v]) => v as ChangeRequest)
    .filter((r) => r?.by === doc.token)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 20);
  return {
    token: doc.token,
    kind: doc.kind,
    entityId: doc.entityId,
    entityName: view.name,
    customerPhone: view.phone,
    customerEmail: view.email,
    balance: view.balance,
    sections: filled(view.sections),
    stationId,
    stationName: text(station.name) || text(company.name) || doc.stationName,
    stationPhone: text(station.phone) || text(company.contacts),
    stationEmail: text(station.email) || text(company.email),
    stationLocation: text(station.location) || text(company.physicalAddress),
    logo: /^(https:|data:image)/.test(text(company.logo))
      ? text(company.logo).slice(0, 400_000)
      : "",
    currencySymbol: doc.currencySymbol,
    paymentMethods: payWays({
      mpesa: rows.get("mpesa_config") as never,
      kopokopo: rows.get("kopokopo_config") as never,
      details: rows.get("payment_details") as never,
      bank: company as never,
    }),
    asAt: new Date().toISOString(),
    expiresAt: doc.expiresAt,
    waitMinutes: waitMinutes(rows.get("change_settings")),
    requests,
  };
}

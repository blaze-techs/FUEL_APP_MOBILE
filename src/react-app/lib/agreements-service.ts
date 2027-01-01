/**
 * agreements-service — FuelPro Agreements (contracts + e-signature).
 *
 * Reverse-engineered from Reatech360's `/admin/agreements`:
 *   - Create a contract/agreement (title, client/signer name, email,
 *     terms text, start/end dates)
 *   - Status lifecycle: draft → sent → signed (signer name + signed_at)
 *   - Send for signature; "sign" records the signer + timestamp
 *   - Track history (sent_at, sent_by, signed_at)
 *
 * Persisted station-scoped to app_kv via cloudStorageService, matching
 * the app-wide cloud-first pattern. Extendible to real e-signature
 * vendors later.
 */

import { useCallback, useMemo } from "react";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";

export const AGREEMENTS_KEY = "agreements";

export type AgreementStatus = "draft" | "sent" | "signed" | "ended";
export type AgreementKind =
  | "supply"
  | "lease"
  | "employment"
  | "service"
  | "credit"
  | "loan"
  | "insurance"
  | "partnership"
  | "other";
export const AGREEMENT_KINDS: Record<AgreementKind, string> = {
  supply: "Supply",
  lease: "Lease",
  employment: "Employment",
  service: "Service",
  credit: "Customer credit",
  loan: "Loan",
  insurance: "Insurance",
  partnership: "Partnership",
  other: "Other",
};
export interface AgreementParty {
  name: string;
  role?: string;
  phone?: string;
  email?: string;
  address?: string;
  idNumber?: string;
}

export interface Agreement {
  id: string;
  title: string;
  clientName: string;
  clientEmail: string;
  terms: string;
  startDate: string | null;
  endDate: string | null;
  status: AgreementStatus;
  signerName: string | null;
  signedAt: string | null;
  sentAt: string | null;
  sentBy: string | null;
  createdAt: string;
  updatedAt: string;
  kind?: AgreementKind;
  /** Contract, policy or file number. */
  reference?: string;
  clientPhone?: string;
  parties?: AgreementParty[];
  value?: number | null;
  currency?: string;
  valuePer?: "once" | "month" | "quarter" | "year" | "litre";
  paymentTerms?: string;
  noticeDays?: number | null;
  /** Goes on by itself when nobody ends it. */
  renews?: boolean;
  /** The paper itself, in the private files of the account. */
  fileUrl?: string;
  fileName?: string;
  /** Signed on the screen, as a small picture. */
  signature?: string;
  endedOn?: string;
}

/**
 * An email with the agreement in it, for the owner to send. The app has no
 * way to send it on its own, so it must never claim that it did.
 */
export function agreementEmailLink(
  a: Pick<
    Agreement,
    "title" | "clientName" | "clientEmail" | "terms" | "startDate" | "endDate"
  >,
  from: string,
): string {
  const body = [
    `Dear ${a.clientName},`,
    `Please review the agreement below and reply to this email to confirm that you accept it.`,
    a.title,
    [
      a.startDate && `Start date: ${a.startDate}`,
      a.endDate && `End date: ${a.endDate}`,
    ]
      .filter(Boolean)
      .join("\n"),
    a.terms,
    from,
  ]
    .filter(Boolean)
    .join("\n\n");
  return `mailto:${encodeURIComponent(a.clientEmail)}?subject=${encodeURIComponent(a.title)}&body=${encodeURIComponent(body)}`;
}

export function normalizeAgreements(v: unknown): Agreement[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((a) => a && typeof a === "object")
    .map((a) => {
      const o = a as Partial<Agreement>;
      return {
        ...o,
        id:
          typeof o.id === "string"
            ? o.id
            : `agr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        title: typeof o.title === "string" ? o.title : "Untitled agreement",
        clientName: typeof o.clientName === "string" ? o.clientName : "",
        clientEmail: typeof o.clientEmail === "string" ? o.clientEmail : "",
        terms: typeof o.terms === "string" ? o.terms : "",
        startDate: typeof o.startDate === "string" ? o.startDate : null,
        endDate: typeof o.endDate === "string" ? o.endDate : null,
        status: ["draft", "sent", "signed", "ended"].includes(
          o.status as string,
        )
          ? (o.status as AgreementStatus)
          : "draft",
        signerName: typeof o.signerName === "string" ? o.signerName : null,
        signedAt: typeof o.signedAt === "string" ? o.signedAt : null,
        sentAt: typeof o.sentAt === "string" ? o.sentAt : null,
        sentBy: typeof o.sentBy === "string" ? o.sentBy : null,
        createdAt:
          typeof o.createdAt === "string"
            ? o.createdAt
            : new Date().toISOString(),
        updatedAt:
          typeof o.updatedAt === "string"
            ? o.updatedAt
            : new Date().toISOString(),
      };
    });
}

export type AgreementState =
  "draft" | "sent" | "active" | "soon" | "over" | "ended";
export const STATE_LABELS: Record<AgreementState, string> = {
  draft: "Draft",
  sent: "Waiting for signature",
  active: "Running",
  soon: "Ends soon",
  over: "Ran out",
  ended: "Ended",
};
const daysTo = (day: string, today: string) =>
  Math.round(
    (new Date(`${day}T12:00:00`).getTime() -
      new Date(`${today}T12:00:00`).getTime()) /
      86_400_000,
  );
/** The day to have said no by: the end, less the notice. */
export function noticeBy(
  a: Pick<Agreement, "endDate" | "noticeDays">,
): string | null {
  if (!a.endDate) return null;
  const d = new Date(`${a.endDate}T12:00:00`);
  d.setDate(d.getDate() - (a.noticeDays || 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function agreementState(a: Agreement, today: string): AgreementState {
  if (a.status === "ended") return "ended";
  if (a.status !== "signed") return a.status;
  if (!a.endDate) return "active";
  if (a.endDate < today) return a.renews ? "active" : "over";
  // Two months ahead, or earlier when the notice is longer.
  return daysTo(noticeBy(a)!, today) <= 60 ? "soon" : "active";
}
/** What it comes to in a year. */
export function yearlyValue(a: Agreement): number {
  const v = Number(a.value) || 0;
  return a.valuePer === "month"
    ? v * 12
    : a.valuePer === "quarter"
      ? v * 4
      : a.valuePer === "year"
        ? v
        : 0;
}

/** Changes build on each other, and reach other devices at once. */
export function useAgreements(stationId?: string, userId?: string) {
  const { data, setData, loading } = useCloudKV<Agreement[]>(
    AGREEMENTS_KEY,
    stationId,
    [],
  );
  const agreements = useMemo(() => normalizeAgreements(data), [data]);
  const change = useCallback(
    (id: string, patch: Partial<Agreement>) =>
      setData((l) =>
        normalizeAgreements(l).map((a) =>
          a.id === id
            ? { ...a, ...patch, updatedAt: new Date().toISOString() }
            : a,
        ),
      ),
    [setData],
  );
  return {
    agreements,
    loading,
    addAgreement: useCallback(
      (a: Partial<Agreement>): Agreement => {
        const now = new Date().toISOString();
        const [rec] = normalizeAgreements([
          {
            ...a,
            id: `agr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            createdAt: now,
            updatedAt: now,
          },
        ]);
        setData((l) => [rec, ...normalizeAgreements(l)]);
        return rec;
      },
      [setData],
    ),
    updateAgreement: change,
    deleteAgreement: useCallback(
      (id: string) =>
        setData((l) => normalizeAgreements(l).filter((a) => a.id !== id)),
      [setData],
    ),
    sendForSignature: useCallback(
      (id: string) =>
        change(id, {
          status: "sent",
          sentAt: new Date().toISOString(),
          sentBy: userId ?? "owner",
        }),
      [change, userId],
    ),
    signAgreement: useCallback(
      (id: string, signerName: string, more: Partial<Agreement> = {}) =>
        change(id, {
          status: "signed",
          signerName: signerName.trim() || null,
          signedAt: new Date().toISOString(),
          ...more,
        }),
      [change],
    ),
  };
}

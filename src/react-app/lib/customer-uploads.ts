/**
 * Papers that credit customers send from their page: proof of payment, an
 * order, or anything else. This is both ends of it: sending (no login) and
 * what the station does with them.
 */
import type { Intake } from "@/react-app/lib/intake-read";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { parseBackupKey } from "@/react-app/lib/stored-key";
import { todayLocalISO } from "@/react-app/lib/dates";

const ROW = "customer_upload_";
export const UPLOAD_LIMIT = 15 * 1024 * 1024;
export const UPLOAD_TYPES =
  "image/*,.pdf,.xls,.xlsx,.csv,.txt,.doc,.docx,application/pdf";

export type UploadKind = "payment" | "order" | "other";
export type UploadStatus = "new" | "accepted" | "filed" | "refused";
export const KIND_WORDS: Record<UploadKind, string> = {
  payment: "Proof of payment",
  order: "Order or request",
  other: "Other paper",
};
/** In the words the customer sees. */
export const STATUS_WORDS: Record<UploadStatus, string> = {
  new: "Waiting for the station",
  accepted: "Payment written in your account",
  filed: "Received",
  refused: "Not accepted",
};

/** What was read from the paper, kept with it so that it is read once. */
export interface Found {
  at: string;
  amount?: number;
  code?: string;
  day?: string;
  payer?: string;
  /** How many records of each kind, by IntakeKind. */
  kinds?: Record<string, number>;
  /** Why nothing could be read. */
  why?: string;
}

export interface CustomerUpload {
  id: string;
  token: string;
  accountId: string;
  customerName: string;
  at: string;
  kind: UploadKind;
  amount?: number;
  code?: string;
  note?: string;
  /** Without these it is only a message about a payment. */
  name?: string;
  path?: string;
  size?: number;
  type?: string;
  status: UploadStatus;
  answer?: string;
  found?: Found;
}
export type SentPaper = Pick<
  CustomerUpload,
  "id" | "at" | "kind" | "name" | "amount" | "code" | "status" | "answer"
>;

/* ------------------------------------------------------------------ */
/* The customer's side                                                 */
/* ------------------------------------------------------------------ */

const REASONS: Record<string, string> = {
  not_found: "This page has ended. Ask the station for a new link.",
  rate_limited: "That was too fast. Wait a minute and try again.",
  too_many_files:
    "You have sent many papers already. Try again tomorrow, or send it to the station on WhatsApp.",
  wrong_type: "Send a photo, a PDF, or an Excel, Word, CSV or text file.",
  too_big: "This file is too big. Up to 15 MB can be sent.",
  empty: "This file is empty.",
  amount_missing: "Enter the amount you paid.",
};

async function ask<T>(
  token: string,
  action: string,
  more: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(`${window.location.origin}/api/customer-upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, action, ...more }),
  }).catch(() => null);
  const d = (await res?.json().catch(() => null)) as
    (T & { success?: boolean; reason?: string }) | null;
  if (!d?.success)
    throw new Error(
      REASONS[d?.reason || ""] ||
        "It was not sent. Check your internet and try again.",
    );
  return d;
}

export interface PaperDetails {
  kind: UploadKind;
  amount?: string;
  code?: string;
  note?: string;
}

const typeOf = (f: File) =>
  f.type ||
  {
    pdf: "application/pdf",
    csv: "text/csv",
    txt: "text/plain",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  }[f.name.split(".").pop()?.toLowerCase() || ""] ||
  "";

/** Send one paper to the station. */
export async function sendPaper(
  token: string,
  file: File,
  details: PaperDetails,
): Promise<void> {
  let out = file;
  // Photos go smaller, and without the place they were taken.
  if (/^image\//.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    const { smallPicture } = await import("@/react-app/lib/public-picture");
    const small = await smallPicture(file, 2400);
    const ending = small.type === "image/png" ? "png" : "jpg";
    out = new File(
      [small],
      `${file.name.replace(/\.\w+$/, "") || "photo"}.${ending}`,
      { type: small.type },
    );
  }
  if (out.size > UPLOAD_LIMIT) throw new Error(REASONS.too_big);
  if (!out.size) throw new Error(REASONS.empty);
  const about = { ...details, name: out.name, type: typeOf(out) };
  const place = await ask<{ id: string; path: string; upload: string }>(
    token,
    "start",
    { ...about, size: out.size },
  );
  const { getSupabaseClient } = await import("@/supabase/client");
  const { error } = await getSupabaseClient()
    .storage.from("fuelpro-files")
    .uploadToSignedUrl(place.path, place.upload, out, {
      contentType: about.type,
    });
  if (error)
    throw new Error("It was not sent. Check your internet and try again.");
  await ask(token, "finish", { ...about, id: place.id });
}

/** Tell about a payment without a paper. */
export const tellPayment = (token: string, details: PaperDetails) =>
  ask(token, "tell", { ...details, kind: "payment" });

export const sentPapers = async (token: string): Promise<SentPaper[]> =>
  (await ask<{ sent?: SentPaper[] }>(token, "list")).sent || [];

/* ------------------------------------------------------------------ */
/* The station's side                                                  */
/* ------------------------------------------------------------------ */

/** One line that says what came in. */
export const paperLine = (u: CustomerUpload, currency: string): string => {
  const amount = u.found?.amount || u.amount;
  return [
    KIND_WORDS[u.kind],
    amount
      ? `${currency} ${amount.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : "",
    u.found?.code || u.code || "",
  ]
    .filter(Boolean)
    .join(", ");
};

const keyOf = (u: CustomerUpload) => `${ROW}${u.token}-${u.id}`;

export async function customerUploads(
  stationId: string | undefined,
): Promise<CustomerUpload[]> {
  const all = await cloudStorageService.getAll<CustomerUpload>(ROW);
  return Object.entries(all)
    .filter(([key, u]) => {
      const at = parseBackupKey(key).stationId;
      return u?.id && u.token && (!at || at === stationId);
    })
    .map(([, u]) => u)
    .sort((a, b) => b.at.localeCompare(a.at));
}

export const CHANGED = "fuelpro:customer-uploads";

export async function changeUpload(
  u: CustomerUpload,
  more: Partial<CustomerUpload>,
  stationId: string | undefined,
): Promise<CustomerUpload> {
  const next = { ...u, ...more };
  await cloudStorageService.set(keyOf(u), next, stationId, {
    throwOnFailure: true,
  });
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: next }));
  return next;
}

export async function deleteUpload(
  u: CustomerUpload,
  stationId: string | undefined,
): Promise<void> {
  if (u.path) {
    const { getSupabaseClient } = await import("@/supabase/client");
    await getSupabaseClient().storage.from("fuelpro-files").remove([u.path]);
  }
  await cloudStorageService.delete(keyOf(u), stationId);
  window.dispatchEvent(new CustomEvent(CHANGED));
}

const files = new Map<string, Promise<File>>();
/** The paper itself, fetched once. */
export function uploadFile(u: CustomerUpload): Promise<File> {
  let f = files.get(u.id);
  if (!f) {
    f = import("@/react-app/lib/private-files")
      .then((m) => m.readPrivateFile(u.path!))
      .then(
        (b) => new File([b], u.name || "paper", { type: u.type || b.type }),
      );
    f.catch(() => files.delete(u.id));
    files.set(u.id, f);
  }
  return f;
}

const MPESA = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z][A-Z0-9]{9}\b/;
const PAID =
  /(?:ksh|kes|kshs|amount(?: paid)?|paid|sent|total)[\s.:/=-]*(?:ksh|kes|kshs)?[\s.:]*(\d[\d, ]*(?:\.\d{1,2})?)/i;

/** The payment in a reading, if there is one. */
export function paymentIn(
  reading: Pick<Intake, "items" | "text">,
  now = new Date().toISOString(),
): Found {
  const counts = new Map<string, number>();
  for (const i of reading.items)
    counts.set(i.kind, (counts.get(i.kind) || 0) + 1);
  const pays = reading.items.filter((i) => i.kind === "payment");
  const p = pays.length === 1 ? pays[0].fields : undefined;
  const text = reading.text || "";
  // Several payments are a statement: nobody can say which one is meant.
  const said = pays.length > 1 ? null : PAID.exec(text);
  const amount =
    Number(p?.amount) || Number(said?.[1].replace(/[, ]/g, "")) || 0;
  const code = (
    p?.receipt ||
    (pays.length > 1 ? "" : MPESA.exec(text)?.[0]) ||
    ""
  ).toUpperCase();
  return {
    at: now,
    ...(amount > 0 && { amount }),
    ...(code && { code }),
    ...(p?.date && { day: p.date }),
    ...(p?.payer && { payer: p.payer }),
    ...(counts.size && { kinds: Object.fromEntries(counts) }),
  };
}

/** Reads a paper that came in, and keeps what was found with it. */
export async function readUpload(
  u: CustomerUpload,
  stationId: string | undefined,
): Promise<CustomerUpload> {
  if (!u.path) return u;
  let found: Found;
  try {
    const { readDocument, whyNot } =
      await import("@/react-app/lib/intake-read");
    const file = await uploadFile(u);
    const why = whyNot(file);
    found = why
      ? { at: new Date().toISOString(), why }
      : paymentIn(await readDocument(file, { today: todayLocalISO() }));
  } catch (e) {
    found = {
      at: new Date().toISOString(),
      why: e instanceof Error ? e.message : "It could not be read.",
    };
  }
  return changeUpload(u, { found }, stationId);
}

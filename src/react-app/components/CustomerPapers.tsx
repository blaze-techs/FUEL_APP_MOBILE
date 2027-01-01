/**
 * Papers that customers sent from their page: the list, and the window where
 * the owner looks at one and decides what happens with it. Nothing is written
 * in the books before the owner says so.
 */
import { useEffect, useState } from "react";
import {
  Check,
  Download,
  FileSearch,
  FileText,
  FolderOpen,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { Pages } from "@/react-app/components/PdfPreview";
import PictureViewer from "@/react-app/components/PictureViewer";
import Modal from "@/react-app/components/ui/Modal";
import { Ask, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCreditBook } from "@/react-app/hooks/useCreditBook";
import {
  onOpenCustomerPaper,
  openCustomerPaper,
  useCustomerInbox,
  useCustomerInboxWatch,
} from "@/react-app/hooks/useCustomerInbox";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import {
  changeUpload,
  deleteUpload,
  KIND_WORDS,
  paperLine,
  readUpload,
  STATUS_WORDS,
  uploadFile,
  type CustomerUpload,
} from "@/react-app/lib/customer-uploads";
import { KINDS, type IntakeKind } from "@/react-app/lib/document-intake";
import { todayLocalISO } from "@/react-app/lib/dates";
import { saveFile } from "@/react-app/lib/file-save";
import { requestIntake } from "@/react-app/lib/intake-read";
import type { BuiltPdf } from "@/react-app/lib/invoice-pdf";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

const countOf = (kinds: Record<string, number> | undefined) =>
  Object.entries(kinds || {})
    .map(([k, n]) => {
      const info = KINDS[k as IntakeKind];
      return info ? `${n} ${n === 1 ? info.one : info.many}` : "";
    })
    .filter(Boolean)
    .join(", ");

/** Mounted once: looks for papers and opens them from anywhere. */
export default function CustomerPapers() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  useCustomerInboxWatch(stationId, !!user?.id);
  const { list } = useCustomerInbox(stationId);
  const [id, setId] = useState("");
  useEffect(() => onOpenCustomerPaper(setId), []);
  useEffect(() => setId(""), [stationId]);
  const upload = list.find((u) => u.id === id);
  return upload ? (
    <PaperDialog key={upload.id} upload={upload} onClose={() => setId("")} />
  ) : null;
}

function PaperDialog({
  upload: u,
  onClose,
}: {
  upload: CustomerUpload;
  onClose: () => void;
}) {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const { accounts, entries, record } = useCreditBook();
  const account = accounts.find((a) => a.id === u.accountId);
  const [file, setFile] = useState<File | null>(null);
  const [lost, setLost] = useState("");
  const [busy, setBusy] = useState("");
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const found = u.found;
  const start = {
    amount: String(found?.amount || u.amount || ""),
    code: found?.code || u.code || "",
    day: found?.day || u.at.slice(0, 10) || todayLocalISO(),
    method: "M-PESA",
  };
  const [typed, setTyped] = useState<Partial<typeof start>>({});
  const pay = { ...start, ...typed };
  const set = (k: keyof typeof start) => (v: string) =>
    setTyped((t) => ({ ...t, [k]: v }));
  const amount = Number(pay.amount.replace(/[, ]/g, "")) || 0;
  const code = pay.code.trim().toUpperCase();
  const twin =
    code.length > 5
      ? entries.find(
          (t) =>
            t.type === "payment" &&
            `${t.description || ""} ${t.sourceId || ""}`
              .toUpperCase()
              .includes(code),
        )
      : undefined;
  const differs =
    !!found?.amount && !!u.amount && Math.abs(found.amount - u.amount) > 0.5;

  useEffect(() => {
    if (!u.path) return;
    let on = true;
    uploadFile(u).then(
      (f) => on && setFile(f),
      (e) => on && setLost(e instanceof Error ? e.message : "not found"),
    );
    return () => {
      on = false;
    };
  }, [u]);

  const act = async (name: string, run: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await run();
      return true;
    } catch (e) {
      toastError(e instanceof Error ? e.message : "This was not saved.");
      return false;
    } finally {
      setBusy("");
    }
  };

  const writePayment = () =>
    act("pay", async () => {
      if (!account)
        throw new Error(
          "This customer's credit account is not there any more.",
        );
      if (!(amount > 0)) throw new Error("Enter the amount.");
      const added = record(account.id, {
        type: "payment",
        amount,
        date: pay.day === todayLocalISO() ? undefined : pay.day,
        description: `Payment received (${[pay.method, code].filter(Boolean).join(" ")})`,
        method: pay.method,
        sourceId: `paper-${u.id}`,
      });
      if (!added) throw new Error("This payment is already in the account.");
      await changeUpload(
        u,
        {
          status: "accepted",
          answer: `${currency} ${formatNumber(amount, 2)}`,
        },
        stationId,
      );
      toastSuccess(
        `${currency} ${formatNumber(amount, 2)} written in the account of ${account.customerName}.`,
      );
      onClose();
    });
  const fileIt = () =>
    act("file", async () => {
      const { saveDocument } = await import("@/react-app/lib/documentStore");
      await saveDocument(file!, {
        folderPath: `Customers/${u.customerName.replace(/[/\\]/g, " ").trim()}`,
        stationId,
      });
      if (u.status === "new")
        await changeUpload(u, { status: "filed" }, stationId);
      toastSuccess("Saved in the Document Center, in the customer's folder.");
    });
  const done = open(u);

  return (
    <Modal
      label={`From ${u.customerName}`}
      onClose={onClose}
      closeOnBackdrop={false}
      className="flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex items-center gap-2 border-b border-gray-200 p-3 dark:border-gray-700">
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold text-gray-900 dark:text-white">
            {KIND_WORDS[u.kind]} from {u.customerName}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {when(u.at)}
            {!done &&
              `. ${STATUS_WORDS[u.status]}${u.answer ? `: ${u.answer}` : ""}`}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close"
          className="flex h-11 w-11 items-center justify-center rounded-lg"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-2">
        <div className="min-w-0">
          {!u.path ? (
            <p className="rounded-lg bg-gray-100 p-4 text-sm text-gray-800 dark:bg-gray-900 dark:text-gray-100">
              No paper came with it. The customer only tells you about a
              payment: look for it in your M-PESA or bank messages before you
              write it down.
            </p>
          ) : lost ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              The paper could not be opened: {lost}
            </p>
          ) : file ? (
            <Paper file={file} />
          ) : (
            <p className="flex items-center gap-2 p-6 text-sm">
              <Loader2 size={16} className="animate-spin" /> Opening
            </p>
          )}
        </div>
        <div className="min-w-0 space-y-4 text-sm text-gray-800 dark:text-gray-200">
          {(u.note || u.amount || u.code) && (
            <section>
              <h4 className="font-semibold">The customer wrote</h4>
              <p className="break-words">
                {[
                  u.amount ? `${currency} ${formatNumber(u.amount, 2)}` : "",
                  u.code,
                  u.note,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </section>
          )}
          {u.path && (
            <section>
              <h4 className="font-semibold">Read from the paper</h4>
              {!found ? (
                <p>It is being read.</p>
              ) : found.why ? (
                <p>It could not be read: {found.why}</p>
              ) : (
                <p>
                  {[
                    found.amount
                      ? `${currency} ${formatNumber(found.amount, 2)}`
                      : "",
                    found.code,
                    found.day,
                    found.payer,
                  ]
                    .filter(Boolean)
                    .join(", ") || "No payment was found on it."}
                  {countOf(found.kinds) && (
                    <span className="block">
                      It holds: {countOf(found.kinds)}.
                    </span>
                  )}
                </p>
              )}
              <button
                type="button"
                className="mt-1 min-h-10 font-medium text-blue-700 underline dark:text-blue-300"
                disabled={!file || !!busy}
                onClick={() => void act("read", () => readUpload(u, stationId))}
              >
                {busy === "read" ? "Reading…" : "Read it again"}
              </button>
            </section>
          )}
          {differs && (
            <p
              role="alert"
              className="rounded-lg border border-amber-500 bg-amber-50 p-3 text-amber-950"
            >
              The customer wrote {currency} {formatNumber(u.amount!, 2)}, the
              paper says {currency} {formatNumber(found!.amount!, 2)}.
            </p>
          )}

          {done && u.kind !== "order" && (
            <section className="space-y-3 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
              <h4 className="font-semibold">
                Write the payment in the account
              </h4>
              {account ? (
                <p>
                  {account.customerName} owes {currency}{" "}
                  {formatNumber(account.balanceUsed, 2)} on the credit account.
                </p>
              ) : (
                <p role="alert">This customer has no credit account now.</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`Amount (${currency})`}>
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    value={pay.amount}
                    onChange={(e) => set("amount")(e.target.value)}
                  />
                </Field>
                <Field label="Paid on">
                  <input
                    type="date"
                    className={inputClass}
                    max={todayLocalISO()}
                    value={pay.day}
                    onChange={(e) => set("day")(e.target.value)}
                  />
                </Field>
                <Field label="Code">
                  <input
                    className={inputClass}
                    value={pay.code}
                    onChange={(e) => set("code")(e.target.value)}
                  />
                </Field>
                <Field label="Paid by">
                  <select
                    className={inputClass}
                    value={pay.method}
                    onChange={(e) => set("method")(e.target.value)}
                  >
                    {["M-PESA", "Bank", "Cash", "Cheque", "Card"].map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </Field>
              </div>
              {twin && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-500 bg-red-50 p-3 text-red-900"
                >
                  A payment with the code {code} is already written down. Do not
                  write it twice.
                </p>
              )}
              <p className="text-xs text-gray-600 dark:text-gray-300">
                A picture can be changed. Look for the code in your own M-PESA
                or bank messages first.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!account || !(amount > 0) || !!busy || !!twin}
                onClick={() => void writePayment()}
              >
                <Check size={16} />
                {busy === "pay" ? "Saving…" : "Write the payment"}
              </button>
            </section>
          )}

          <div className="flex flex-wrap gap-2">
            {u.path && (
              <>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!file}
                  onClick={() => {
                    requestIntake({ files: [file!], asked: true });
                    onClose();
                  }}
                >
                  <FileSearch size={16} /> Send its data to the tabs
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!file || !!busy}
                  onClick={() => void fileIt()}
                >
                  <FolderOpen size={16} />
                  {busy === "file" ? "Saving…" : "Keep in Document Center"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!file}
                  onClick={() => void saveFile(file!, file!.name, file!.type)}
                >
                  <Download size={16} /> Download
                </button>
              </>
            )}
            {done && (
              <>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() =>
                    void act("seen", () =>
                      changeUpload(u, { status: "filed" }, stationId),
                    ).then((ok) => ok && onClose())
                  }
                >
                  Received, nothing to write
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() => setRefusing((v) => !v)}
                >
                  Do not accept
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-outline"
              disabled={!!busy}
              onClick={() => setDeleting(true)}
            >
              <Trash2 size={16} /> Delete
            </button>
          </div>
          {refusing && done && (
            <div className="space-y-2">
              <Field label="Why? The customer sees this on their page.">
                <input
                  className={inputClass}
                  maxLength={200}
                  value={reason}
                  placeholder="The payment did not reach us"
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!reason.trim() || !!busy}
                onClick={() =>
                  void act("no", () =>
                    changeUpload(
                      u,
                      { status: "refused", answer: reason.trim() },
                      stationId,
                    ),
                  ).then((ok) => ok && onClose())
                }
              >
                Tell the customer
              </button>
            </div>
          )}
        </div>
      </div>
      {deleting && (
        <Ask
          title="Delete this paper?"
          yes="Delete"
          onNo={() => setDeleting(false)}
          onYes={() => {
            setDeleting(false);
            void act("delete", () => deleteUpload(u, stationId)).then(
              (ok) => ok && onClose(),
            );
          }}
        >
          It is deleted for good, also from the customer&apos;s list. A payment
          that was written down stays.
        </Ask>
      )}
    </Modal>
  );
}
const open = (u: CustomerUpload) => u.status === "new";

/** The paper itself, whatever kind it is. */
function Paper({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  const [big, setBig] = useState(false);
  const [text, setText] = useState("");
  const [pdf, setPdf] = useState<BuiltPdf | null>(null);
  const picture = file.type.startsWith("image/");
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    if (file.type === "application/pdf")
      setPdf({ blob: file, filename: file.name, title: file.name });
    else if (!file.type.startsWith("image/"))
      void import("@/react-app/lib/file-text")
        .then((m) => m.printedText(file))
        .then(setText, () => {});
    return () => URL.revokeObjectURL(u);
  }, [file]);
  if (picture)
    return (
      <>
        {url && (
          <button
            type="button"
            className="block w-full cursor-zoom-in rounded-lg bg-gray-100 dark:bg-gray-900"
            aria-label="Look at the picture"
            onClick={() => setBig(true)}
          >
            <img
              src={url}
              alt={file.name}
              className="mx-auto max-h-[60dvh] w-auto max-w-full object-contain"
            />
          </button>
        )}
        {big && (
          <PictureViewer
            pictures={[{ url, caption: file.name }]}
            start={0}
            onClose={() => setBig(false)}
          />
        )}
      </>
    );
  if (pdf)
    return (
      <div className="max-h-[65dvh] overflow-y-auto rounded-lg bg-gray-100 p-2 dark:bg-gray-900">
        <Pages pdf={pdf} />
      </div>
    );
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 font-medium text-gray-900 dark:text-white">
        <FileText size={16} /> {file.name}
      </p>
      <pre className="max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-lg bg-gray-100 p-3 text-xs text-gray-900 dark:bg-gray-900 dark:text-gray-100">
        {text.slice(0, 20_000) || "Download it to look at it."}
      </pre>
    </div>
  );
}

/** The list in the Customer Portal. */
export function CustomerPaperList({
  accountId,
  currency,
}: {
  /** One customer; everybody when left out. */
  accountId?: string;
  currency: string;
}) {
  const { currentStation } = useStations();
  const { list, loaded } = useCustomerInbox(currentStation?.id);
  const [all, setAll] = useState(false);
  const mine = list.filter((u) => !accountId || u.accountId === accountId);
  const shown = all ? mine : mine.slice(0, 8);
  const waiting = mine.filter(open).length;
  if (!mine.length)
    return (
      <p className="text-sm text-gray-700 dark:text-gray-300">
        {loaded
          ? "Nothing yet. On their page, customers can send a proof of payment or another paper. It is read for you and shows here and under the bell."
          : "Looking."}
      </p>
    );
  return (
    <>
      {waiting > 0 && (
        <p className="mb-2 text-sm font-medium text-amber-800 dark:text-amber-300">
          {waiting} {waiting === 1 ? "waits" : "wait"} for you
        </p>
      )}
      <ul className="divide-y divide-gray-200 dark:divide-gray-700">
        {shown.map((u) => (
          <li key={u.id}>
            <button
              type="button"
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left"
              onClick={() => openCustomerPaper(u.id)}
            >
              <span className="min-w-0 flex-1 basis-48">
                <span className="block break-words text-sm font-medium text-gray-900 dark:text-white">
                  {accountId ? paperLine(u, currency) : u.customerName}
                </span>
                <span className="block text-xs text-gray-600 dark:text-gray-300">
                  {accountId ? "" : `${paperLine(u, currency)}. `}
                  {when(u.at)}
                </span>
              </span>
              <span
                className={`text-sm ${open(u) ? "font-semibold text-amber-800 dark:text-amber-300" : "text-gray-600 dark:text-gray-300"}`}
              >
                {open(u)
                  ? "Look at it"
                  : {
                      accepted: "Written down",
                      filed: "Received",
                      refused: "Not accepted",
                      new: "",
                    }[u.status]}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {mine.length > 8 && (
        <button
          type="button"
          className="btn btn-outline mt-2"
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Show fewer" : `Show all ${mine.length}`}
        </button>
      )}
    </>
  );
}

/** On a customer's page: send a proof of payment or another paper. */
import { useEffect, useRef, useState } from "react";
import { MessageCircle, Paperclip, Send, X } from "lucide-react";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import type { CustomerPortalDocument } from "@/react-app/lib/customer-portal-service";
import {
  KIND_WORDS,
  sendPaper,
  sentPapers,
  STATUS_WORDS,
  tellPayment,
  UPLOAD_LIMIT,
  UPLOAD_TYPES,
  type SentPaper,
  type UploadKind,
} from "@/react-app/lib/customer-uploads";
import { intlPhone } from "@/react-app/lib/intl-phone";
import { whatsappLink } from "@/react-app/lib/mini-site-service";

export default function SendToStation({
  doc,
}: {
  doc: CustomerPortalDocument;
}) {
  const [kind, setKind] = useState<UploadKind>("payment");
  const [files, setFiles] = useState<File[]>([]);
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [step, setStep] = useState("");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [sent, setSent] = useState<SentPaper[]>([]);
  const pick = useRef<HTMLInputElement>(null);
  const { token } = doc;
  useEffect(() => {
    let on = true;
    const look = () =>
      void sentPapers(token).then(
        (l) => on && setSent(l),
        () => {},
      );
    look();
    const again = () => document.visibilityState === "visible" && look();
    document.addEventListener("visibilitychange", again);
    return () => {
      on = false;
      document.removeEventListener("visibilitychange", again);
    };
  }, [token]);

  const pay = kind === "payment";
  const ready = files.length > 0 || (pay && Number(amount) > 0);
  const send = async () => {
    setSaid(null);
    const details = {
      kind,
      note: note.trim(),
      ...(pay && { amount, code }),
    };
    let done = 0;
    try {
      if (!files.length) {
        setStep("Sending…");
        await tellPayment(token, details);
      }
      for (const [i, f] of files.entries()) {
        setStep(
          files.length > 1
            ? `Sending ${i + 1} of ${files.length}…`
            : "Sending…",
        );
        await sendPaper(token, f, details);
        done++;
      }
      setSaid({
        ok: true,
        text: pay
          ? "Sent. Your balance changes after the station has checked the payment."
          : "Sent to the station.",
      });
      setFiles([]);
      setAmount("");
      setCode("");
      setNote("");
    } catch (e) {
      setFiles((l) => l.slice(done));
      setSaid({
        ok: false,
        text: e instanceof Error ? e.message : "It was not sent.",
      });
    } finally {
      setStep("");
      if (pick.current) pick.current.value = "";
      void sentPapers(token).then(setSent, () => {});
    }
  };
  const message = pay
    ? `Hello ${doc.stationName}, I paid ${doc.currencySymbol} ${amount} for the account of ${doc.customerName}.${code ? ` The payment code is ${code.toUpperCase()}.` : ""} Please write it in my account.`
    : `Hello ${doc.stationName}, this is ${doc.customerName}. ${note}`;

  return (
    <section
      aria-label="Send to the station"
      className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-white/5 sm:p-5"
    >
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
          <Paperclip className="h-4 w-4 text-emerald-600" /> Send to the station
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          A proof of payment, an order or another paper. Only the station sees
          it.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(KIND_WORDS) as UploadKind[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === kind}
            onClick={() => setKind(k)}
            className={`min-h-10 rounded-full border px-3 text-sm ${
              k === kind
                ? "border-emerald-700 bg-emerald-50 font-semibold text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/10 dark:text-emerald-200"
                : "border-gray-300 text-gray-800 dark:border-white/20 dark:text-gray-200"
            }`}
          >
            {KIND_WORDS[k]}
          </button>
        ))}
      </div>
      <div>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!!step}
          onClick={() => pick.current?.click()}
        >
          <Paperclip size={16} /> Choose a photo or file
        </button>
        <input
          ref={pick}
          type="file"
          multiple
          accept={UPLOAD_TYPES}
          data-intake="off"
          aria-label="Photo or file"
          className="hidden"
          onChange={(e) =>
            setFiles((l) => [...l, ...(e.target.files || [])].slice(0, 5))
          }
        />
        <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
          Photo, PDF, Excel, Word, CSV or text, up to{" "}
          {UPLOAD_LIMIT / 1024 / 1024} MB, 5 at a time.
        </p>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1">
            {files.map((f, i) => (
              <li
                key={`${f.name}-${i}`}
                className="flex items-center gap-2 rounded-lg bg-gray-100 pl-3 text-sm text-gray-900 dark:bg-white/10 dark:text-gray-100"
              >
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <button
                  type="button"
                  aria-label={`Leave out ${f.name}`}
                  className="flex h-10 w-10 items-center justify-center"
                  disabled={!!step}
                  onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {pay && (
          <>
            <Field label={`Amount paid (${doc.currencySymbol})`}>
              <input
                className={inputClass}
                inputMode="decimal"
                value={amount}
                onChange={(e) =>
                  setAmount(e.target.value.replace(/[^\d.]/g, ""))
                }
              />
            </Field>
            <Field label="M-PESA or bank code">
              <input
                className={`${inputClass} uppercase`}
                autoCapitalize="characters"
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/[^\w-]/g, "").slice(0, 30))
                }
              />
            </Field>
          </>
        )}
        <Field label="Note (optional)" className="sm:col-span-2">
          <input
            className={inputClass}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready || !!step}
          onClick={() => void send()}
        >
          <Send size={16} /> {step || "Send"}
        </button>
        {doc.stationPhone && (
          <a
            className="btn btn-outline"
            href={whatsappLink(
              intlPhone(doc.stationPhone, doc.country),
              message,
            )}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={16} /> WhatsApp
          </a>
        )}
      </div>
      {said && (
        <p
          role={said.ok ? "status" : "alert"}
          className={`text-sm font-medium ${said.ok ? "text-emerald-800 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}
        >
          {said.text}
        </p>
      )}
      {sent.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-gray-900 dark:text-white">
            What you sent
          </h3>
          <ul className="divide-y divide-gray-200 dark:divide-white/10">
            {sent.slice(0, 20).map((s) => (
              <li key={s.id} className="py-2 text-sm">
                <span className="block break-words text-gray-900 dark:text-gray-100">
                  {[
                    KIND_WORDS[s.kind] || "Paper",
                    s.amount
                      ? `${doc.currencySymbol} ${s.amount.toLocaleString("en")}`
                      : "",
                    s.code,
                    s.name,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
                <span
                  className={`block ${s.status === "refused" ? "text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-300"}`}
                >
                  {new Date(s.at).toLocaleDateString("en-GB", {
                    dateStyle: "medium",
                  })}
                  . {STATUS_WORDS[s.status] || ""}
                  {s.answer ? `: ${s.answer}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

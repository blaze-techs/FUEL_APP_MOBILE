/* Agreements: contracts, leases and other papers that bind the station. A
 * paper is uploaded or photographed and its details are read from it, or a new
 * one is written here, sent and signed. Ends and notice days are watched. */
import { sameName } from "@/react-app/lib/names";
import {
  Camera,
  Check,
  Download,
  FileSignature,
  FileText,
  Loader2,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { PdfDialog } from "@/react-app/components/PdfPreview";
import SignatureCanvas from "@/react-app/components/SignatureCanvas";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { usePeople } from "@/react-app/hooks/usePeople";
import { agreementPdf, amountText } from "@/react-app/lib/agreement-pdf";
import {
  endOfTerm,
  pagesToPdf,
  readAgreement,
  type AgreementReading,
} from "@/react-app/lib/agreement-reader";
import {
  AGREEMENT_KINDS,
  agreementEmailLink,
  agreementState,
  noticeBy,
  STATE_LABELS,
  useAgreements,
  yearlyValue,
  type Agreement,
  type AgreementKind,
  type AgreementState,
} from "@/react-app/lib/agreements-service";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { openPrivateFile } from "@/react-app/lib/private-files";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";
import { getSupabaseClient } from "@/supabase/client";

const TONES: Record<AgreementState, string> = {
  draft: "bg-gray-200 text-gray-900",
  sent: "bg-blue-100 text-blue-900",
  active: "bg-emerald-100 text-emerald-900",
  soon: "bg-amber-100 text-amber-900",
  over: "bg-red-100 text-red-900",
  ended: "bg-gray-200 text-gray-900",
};
/** To start from. A lawyer should see a contract of weight. */
const STARTERS: Array<Partial<Agreement> & { title: string }> = [
  {
    title: "Fuel on account",
    kind: "credit",
    noticeDays: 30,
    terms:
      "The station supplies fuel to the vehicles that the customer names in writing.\nThe customer pays the full balance within 30 days of each statement.\nThe balance never goes above the credit limit agreed in writing.\nFuel is charged at the pump price of the day.\nThe station can stop supply while a statement is unpaid.",
  },
  {
    title: "Fuel supply to the station",
    kind: "supply",
    noticeDays: 60,
    terms:
      "The supplier delivers the ordered quantity and grade to the station's tanks.\nBoth sides dip the tank before and after each delivery and sign the readings.\nShortages above 0.5% are taken off the invoice.\nFuel that fails a quality test is taken back at the supplier's cost.",
  },
  {
    title: "Employment",
    kind: "employment",
    valuePer: "month",
    noticeDays: 30,
    terms:
      "The employee works up to 52 hours a week, with one day of rest.\nThe employee gets 21 working days of paid leave after a year.\nPay is made by the last day of each month, less PAYE, NSSF, SHA and the housing levy.\nEither side can end this in writing with the notice above.",
  },
  {
    title: "Lease",
    kind: "lease",
    valuePer: "month",
    noticeDays: 90,
    terms:
      "The rent is paid in advance by the 5th of each month.\nThe tenant keeps the place clean and in good order.\nThe landlord repairs the roof, walls and main pipes.\nThe tenant does not hand the place to others without written consent.",
  },
  {
    title: "Service and repairs",
    kind: "service",
    noticeDays: 30,
    terms:
      "The contractor comes within 24 hours of a call about a pump that is down.\nWork starts only after the station accepts the price.\nThe contractor follows the station's safety rules and permits to work.",
  },
];
type Form = Partial<Agreement>;

export default function AgreementsPanel() {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const { state } = useFuel();
  const { people } = usePeople();
  const {
    agreements,
    loading,
    addAgreement,
    updateAgreement,
    deleteAgreement,
    sendForSignature,
    signAgreement,
  } = useAgreements(currentStation?.id, user?.id);
  const currency = getCurrencySymbol(currentStation?.currency);
  const today = todayLocalISO();
  const station = {
    name: currentStation?.name || state.companyData?.name || "The station",
    address: currentStation?.location || state.companyData?.physicalAddress,
    phone: currentStation?.phone || state.companyData?.contacts,
    currency,
  };
  const own = [
    currentStation?.name,
    state.companyData?.name,
    user?.name,
  ].filter(Boolean) as string[];

  const [form, setForm] = useState<Form | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<File[]>([]);
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<AgreementReading | null>(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<AgreementState | "all">("all");
  const [search, setSearch] = useState("");
  const [signing, setSigning] = useState<Agreement | null>(null);
  const [signer, setSigner] = useState("");
  const [showing, setShowing] = useState<Agreement | null>(null);
  const [asking, setAsking] = useState<{
    title: string;
    yes: string;
    body: string;
    act: () => void;
  } | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const close = () => {
    setForm(null);
    setFile(null);
    setRead(null);
    setPages([]);
  };
  const take = async (files: File[]) => {
    if (!files.length) return;
    setReading(true);
    setRead(null);
    try {
      const pictures = files.every((f) => f.type.startsWith("image/"));
      if (!pictures && files.length > 1)
        throw new Error("Choose one file, or only photos of its pages.");
      const one = pictures ? await pagesToPdf(files) : files[0];
      if (one.size > 20_000_000)
        throw new Error("The file is bigger than 20 MB.");
      // A single photo is read as it is: sharper than inside a PDF.
      const r = await readAgreement(
        pictures && files.length === 1 ? files[0] : one,
        own,
      );
      setFile(
        new File([one], pictures ? "agreement.pdf" : files[0].name, {
          type: one.type,
        }),
      );
      setRead(r);
      setForm((f) => {
        // A change to an agreement that is open keeps what was typed.
        const got = Object.fromEntries(
          Object.entries(r.found).filter(
            ([, v]) => v !== "" && v !== null && v !== undefined,
          ),
        );
        return f?.id ? { ...got, ...f } : { status: "draft", ...got };
      });
      setPages([]);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      toastError((e as Error).message || "That file could not be read.");
    } finally {
      setReading(false);
    }
  };

  const upload = async (f: File): Promise<string> => {
    const client = getSupabaseClient();
    const { data } = await client.auth.getUser();
    if (!data.user) throw new Error("Log in again to keep the file.");
    const path = `documents/${data.user.id}/agreements/${Date.now()}_${f.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60)}`;
    const { error } = await client.storage
      .from("fuelpro-files")
      .upload(path, f, { contentType: f.type, upsert: false });
    if (error) throw new Error(error.message);
    return path;
  };

  const save = async () => {
    if (!form) return;
    const title = form.title?.trim();
    const clientName = form.clientName?.trim();
    if (!title) return toastError("Enter the title.");
    if (!clientName) return toastError("Enter the other party.");
    if (form.startDate && form.endDate && form.endDate < form.startDate)
      return toastError("The last day cannot be before the first.");
    const twin = agreements.find(
      (a) =>
        a.id !== form.id &&
        a.title.toLowerCase() === title.toLowerCase() &&
        sameName("customer", a.clientName, clientName) &&
        (a.startDate || "") === (form.startDate || ""),
    );
    if (twin) return toastError("This agreement is in the list already.");
    setSaving(true);
    try {
      const d: Form = { ...form, title, clientName };
      if (file) {
        d.fileUrl = await upload(file);
        d.fileName = file.name;
      }
      if (form.id) updateAgreement(form.id, d);
      else addAgreement(d);
      toastSuccess("Agreement saved.");
      close();
    } catch (e) {
      toastError(`The file was not saved: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const withState = agreements.map((a) => ({
    a,
    s: agreementState(a, today),
  }));
  const q = search.trim().toLowerCase();
  const order: AgreementState[] = [
    "over",
    "soon",
    "sent",
    "draft",
    "active",
    "ended",
  ];
  const shown = withState
    .filter(
      ({ a, s }) =>
        (filter === "all" || s === filter) &&
        (!q ||
          `${a.title} ${a.clientName} ${a.reference || ""} ${a.terms}`
            .toLowerCase()
            .includes(q)),
    )
    .sort(
      (x, y) =>
        order.indexOf(x.s) - order.indexOf(y.s) ||
        (x.a.endDate || "9").localeCompare(y.a.endDate || "9"),
    );
  const n = (s: AgreementState) => withState.filter((x) => x.s === s).length;
  const yearly = withState
    .filter((x) => x.s === "active" || x.s === "soon")
    .reduce((t, x) => t + yearlyValue(x.a), 0);
  const isNew = form && !form.id;

  return (
    <div className="space-y-5" data-ux-surface="agreements">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <FileSignature
              size={24}
              className="text-amber-600 dark:text-amber-400"
            />
            Agreements
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Contracts, leases and policies, and when they end.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            data-intake="off"
            aria-label="Photograph a page"
            onChange={(e) => {
              const f = [...(e.target.files || [])];
              e.target.value = "";
              setPages((p) => [...p, ...f]);
            }}
          />
          <input
            ref={picker}
            type="file"
            multiple
            accept="image/*,application/pdf,.docx,.txt"
            className="hidden"
            data-intake="off"
            aria-label="Agreement file"
            onChange={(e) => {
              const f = [...(e.target.files || [])];
              e.target.value = "";
              void take(f);
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={reading}
            onClick={() => camera.current?.click()}
          >
            <Camera size={16} /> Photograph
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={reading}
            onClick={() => picker.current?.click()}
          >
            <Upload size={16} /> Upload
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={reading}
            onClick={() => {
              close();
              setForm({ status: "draft", startDate: today, kind: "supply" });
            }}
          >
            <Plus size={16} /> Write new
          </button>
        </div>
      </div>

      {pages.length > 0 && !reading && (
        <div className="card flex flex-wrap items-center gap-3">
          <span className="min-w-[10rem] flex-1">
            {pages.length} {pages.length === 1 ? "page" : "pages"} photographed
          </span>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => camera.current?.click()}
          >
            <Camera size={16} /> Next page
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void take(pages)}
          >
            <Check size={16} /> That is all, read it
          </button>
          <button
            type="button"
            className="p-2"
            aria-label="Throw the photos away"
            onClick={() => setPages([])}
          >
            <X size={18} />
          </button>
        </div>
      )}
      {reading && (
        <p className="card flex items-center gap-2" role="status">
          <Loader2 size={18} className="animate-spin" /> Reading the agreement
        </p>
      )}

      {form && (
        <form
          className="card space-y-4"
          aria-label="Agreement"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h3 className="font-semibold">
            {isNew
              ? read
                ? "Check what was read"
                : "New agreement"
              : "Change agreement"}
          </h3>
          {read && (
            <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-900/30 dark:text-amber-100">
              {read.other && (
                <p className="font-semibold">
                  This does not look like an agreement.
                </p>
              )}
              {read.onDevice && (
                <p>
                  The online reader did not answer, so this was read on this
                  device. Check every field.
                </p>
              )}
              {read.missing.length > 0 && (
                <p>Not in the paper: {read.missing.join(", ")}.</p>
              )}
              {read.check.length > 0 && (
                <p>Look at again: {[...new Set(read.check)].join("; ")}.</p>
              )}
              {!read.other &&
                !read.onDevice &&
                !read.missing.length &&
                !read.check.length && <p>Everything was found.</p>}
            </div>
          )}
          {isNew && !read && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              Start from:
              {STARTERS.map((s) => (
                <button
                  key={s.title}
                  type="button"
                  className="underline"
                  onClick={() => setForm({ ...form, ...s })}
                >
                  {s.title}
                </button>
              ))}
            </div>
          )}
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Title" className="sm:col-span-2">
              <input
                className={inputClass}
                value={form.title || ""}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </Field>
            <Field label="Kind">
              <select
                className={inputClass}
                value={form.kind || "other"}
                onChange={(e) =>
                  setForm({ ...form, kind: e.target.value as AgreementKind })
                }
              >
                {Object.entries(AGREEMENT_KINDS).map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Number">
              <input
                className={inputClass}
                value={form.reference || ""}
                onChange={(e) =>
                  setForm({ ...form, reference: e.target.value })
                }
              />
            </Field>
            <Field
              label="Other party"
              className="sm:col-span-2"
              hint={
                (form.parties?.length || 0) > 1 ? (
                  <>
                    In the paper:{" "}
                    {form.parties!.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        className="mr-2 underline"
                        onClick={() =>
                          setForm({
                            ...form,
                            clientName: p.name,
                            clientPhone: p.phone || "",
                            clientEmail: p.email || "",
                          })
                        }
                      >
                        {p.name}
                        {p.role && ` (${p.role})`}
                      </button>
                    ))}
                  </>
                ) : undefined
              }
            >
              <input
                className={inputClass}
                list="agreement-people"
                value={form.clientName || ""}
                onChange={(e) => {
                  const p = people.find((x) => x.name === e.target.value);
                  setForm({
                    ...form,
                    clientName: e.target.value,
                    clientPhone: p?.phone || form.clientPhone,
                    clientEmail: p?.email || form.clientEmail,
                  });
                }}
              />
              <datalist id="agreement-people">
                {people.map((p) => (
                  <option key={p.id} value={p.name} />
                ))}
              </datalist>
            </Field>
            <Field label="Phone">
              <input
                inputMode="tel"
                className={inputClass}
                value={form.clientPhone || ""}
                onChange={(e) =>
                  setForm({ ...form, clientPhone: e.target.value })
                }
              />
            </Field>
            <Field label="Email">
              <input
                type="email"
                className={inputClass}
                value={form.clientEmail || ""}
                onChange={(e) =>
                  setForm({ ...form, clientEmail: e.target.value })
                }
              />
            </Field>
            <Field label="First day">
              <input
                type="date"
                className={inputClass}
                value={form.startDate || ""}
                onChange={(e) =>
                  setForm({ ...form, startDate: e.target.value || null })
                }
              />
            </Field>
            <Field
              label="Last day"
              hint={
                form.startDate ? (
                  <>
                    {[12, 24, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="mr-2 underline"
                        onClick={() =>
                          setForm({
                            ...form,
                            endDate: endOfTerm(form.startDate!, m),
                          })
                        }
                      >
                        {m / 12} {m === 12 ? "year" : "years"}
                      </button>
                    ))}
                  </>
                ) : undefined
              }
            >
              <input
                type="date"
                className={inputClass}
                value={form.endDate || ""}
                onChange={(e) =>
                  setForm({ ...form, endDate: e.target.value || null })
                }
              />
            </Field>
            <Field label={`Amount (${form.currency || currency})`}>
              <input
                inputMode="decimal"
                className={inputClass}
                value={form.value ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    value: e.target.value
                      ? Number(e.target.value.replace(/,/g, "")) || 0
                      : null,
                  })
                }
              />
            </Field>
            <Field label="Paid">
              <select
                className={inputClass}
                value={form.valuePer || "once"}
                onChange={(e) =>
                  setForm({
                    ...form,
                    valuePer: e.target.value as Agreement["valuePer"],
                  })
                }
              >
                <option value="once">Once, or in all</option>
                <option value="month">A month</option>
                <option value="quarter">A quarter</option>
                <option value="year">A year</option>
                <option value="litre">A litre</option>
              </select>
            </Field>
            <Field label="Notice, in days">
              <input
                inputMode="numeric"
                className={inputClass}
                value={form.noticeDays ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    noticeDays: Number(e.target.value) || null,
                  })
                }
              />
            </Field>
            <Field
              label="How it is paid"
              className="sm:col-span-2 lg:col-span-3"
            >
              <input
                className={inputClass}
                value={form.paymentTerms || ""}
                onChange={(e) =>
                  setForm({ ...form, paymentTerms: e.target.value })
                }
              />
            </Field>
            <Field label="Terms" className="sm:col-span-2 lg:col-span-4">
              <textarea
                rows={6}
                className={inputClass}
                value={form.terms || ""}
                onChange={(e) => setForm({ ...form, terms: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!form.renews}
                onChange={(e) => setForm({ ...form, renews: e.target.checked })}
              />
              Goes on by itself when nobody ends it
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.status === "signed"}
                onChange={(e) =>
                  setForm({
                    ...form,
                    status: e.target.checked ? "signed" : "draft",
                    signedAt: e.target.checked
                      ? form.signedAt || form.startDate || today
                      : null,
                  })
                }
              />
              Signed already
              {form.status === "signed" && form.signerName
                ? `, by ${form.signerName}`
                : ""}
            </label>
          </div>
          {(file || form.fileName) && (
            <p className="flex items-center gap-2 text-sm">
              <FileText size={16} /> {file?.name || form.fileName}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving" : "Save agreement"}
            </button>
            <button type="button" className="btn btn-outline" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Running"
          value={n("active") + n("soon")}
          note={
            yearly ? `${currency} ${formatNumber(yearly, 0)} a year` : undefined
          }
        />
        <Stat
          label="End soon"
          value={n("soon")}
          tone={n("soon") ? "warn" : "good"}
        />
        <Stat
          label="Ran out"
          value={n("over")}
          tone={n("over") ? "bad" : "good"}
        />
        <Stat label="Not signed yet" value={n("sent") + n("draft")} />
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Search agreements"
            placeholder="Title, party, number or words"
            className={`${inputClass} min-w-[12rem] flex-1`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Which agreements"
            className={`${inputClass} !w-auto`}
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
          >
            <option value="all">All</option>
            {Object.entries(STATE_LABELS).map(([id, l]) => (
              <option key={id} value={id}>
                {l}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!shown.length}
            onClick={() =>
              downloadCsv(`agreements-${today}.csv`, [
                [
                  "Title",
                  "Kind",
                  "Other party",
                  "Status",
                  "From",
                  "Until",
                  "Say no by",
                  "Amount",
                  "Number",
                  "Signed by",
                ],
                ...shown.map(({ a, s }) => [
                  a.title,
                  a.kind ? AGREEMENT_KINDS[a.kind] : "",
                  a.clientName,
                  STATE_LABELS[s],
                  a.startDate,
                  a.endDate,
                  noticeBy(a),
                  amountText(a, currency),
                  a.reference,
                  a.signerName,
                ]),
              ])
            }
          >
            <Download size={16} /> CSV
          </button>
        </div>
        {shown.length === 0 ? (
          <Empty>
            {loading
              ? "Loading."
              : agreements.length
                ? "Nothing matches."
                : "No agreements yet. Photograph or upload one, and its details are filled in for you."}
          </Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {shown.map(({ a, s }) => (
              <li key={a.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-start gap-3">
                  <span className="min-w-[12rem] flex-1">
                    <span className="font-medium">{a.title}</span>
                    <span className="block text-sm text-gray-600 dark:text-gray-300">
                      {[
                        a.clientName,
                        a.kind && AGREEMENT_KINDS[a.kind],
                        a.startDate && a.endDate
                          ? `${a.startDate} to ${a.endDate}`
                          : a.startDate
                            ? `from ${a.startDate}`
                            : a.endDate && `until ${a.endDate}`,
                        amountText(a, currency),
                        a.signerName && `signed by ${a.signerName}`,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                    {s === "soon" && (
                      <span className="block text-sm font-semibold text-amber-800 dark:text-amber-300">
                        {noticeBy(a)! < today
                          ? `The day to give notice was ${noticeBy(a)}.`
                          : `Give notice or renew by ${noticeBy(a)}.`}
                      </span>
                    )}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[s]}`}
                  >
                    {STATE_LABELS[s]}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {a.fileUrl && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        void openPrivateFile(a.fileUrl!).catch(() =>
                          toastError("The file could not be opened."),
                        )
                      }
                    >
                      <FileText size={14} /> The paper
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setShowing(a)}
                  >
                    <FileText size={14} /> As PDF
                  </button>
                  {(s === "draft" || s === "sent") && (
                    <>
                      {a.clientEmail && (
                        <a
                          className="btn btn-outline btn-sm"
                          href={agreementEmailLink(a, station.name)}
                          onClick={() => sendForSignature(a.id)}
                        >
                          <Mail size={14} /> Email
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          window.open(
                            `https://wa.me/${(a.clientPhone || "").replace(/\D/g, "").replace(/^0/, "254")}?text=${encodeURIComponent(
                              [
                                a.title,
                                `Between ${station.name} and ${a.clientName}.`,
                                a.terms,
                                "Please reply if you agree, and come to sign.",
                              ]
                                .filter(Boolean)
                                .join("\n\n"),
                            )}`,
                            "_blank",
                            "noopener",
                          );
                          sendForSignature(a.id);
                        }}
                      >
                        <MessageSquare size={14} /> WhatsApp
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          setSigning(a);
                          setSigner(a.clientName);
                        }}
                      >
                        <FileSignature size={14} /> Sign
                      </button>
                    </>
                  )}
                  {(s === "soon" || s === "over" || s === "active") &&
                    a.endDate && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          const start = new Date(`${a.endDate}T12:00:00`);
                          start.setDate(start.getDate() + 1);
                          const from = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
                          const {
                            id: _id,
                            fileUrl: _f,
                            fileName: _n,
                            signature: _s,
                            ...rest
                          } = a;
                          setRead(null);
                          setFile(null);
                          setForm({
                            ...rest,
                            status: "draft",
                            signerName: null,
                            signedAt: null,
                            sentAt: null,
                            startDate: from,
                            endDate: endOfTerm(from, 12),
                          });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        <RefreshCw size={14} /> Renew
                      </button>
                    )}
                  {(s === "active" || s === "soon" || s === "over") && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        setAsking({
                          title: `End ${a.title}?`,
                          yes: "It has ended",
                          body: `With ${a.clientName}. It stays in the list as ended.`,
                          act: () =>
                            updateAgreement(a.id, {
                              status: "ended",
                              endedOn: today,
                            }),
                        })
                      }
                    >
                      End it
                    </button>
                  )}
                  <button
                    type="button"
                    className="p-2"
                    aria-label={`Change ${a.title}`}
                    onClick={() => {
                      setRead(null);
                      setFile(null);
                      setForm(a);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Delete ${a.title}`}
                    onClick={() =>
                      setAsking({
                        title: `Delete ${a.title}?`,
                        yes: "Delete agreement",
                        body: `With ${a.clientName}. This cannot be undone.`,
                        act: () => deleteAgreement(a.id),
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {signing && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Sign ${signing.title}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-auto rounded-xl bg-white p-5 dark:bg-gray-800">
            <h3 className="text-lg font-semibold">Sign {signing.title}</h3>
            <Field label="Name of who signs">
              <input
                className={inputClass}
                value={signer}
                onChange={(e) => setSigner(e.target.value)}
              />
            </Field>
            <p className="text-sm">
              They sign here with a finger, or on paper and you note it.
            </p>
            <SignatureCanvas
              onSave={(signature) => {
                if (!signer.trim()) return toastError("Enter the name first.");
                signAgreement(signing.id, signer, { signature });
                setSigning(null);
                toastSuccess("Signed.");
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  if (!signer.trim())
                    return toastError("Enter the name first.");
                  signAgreement(signing.id, signer);
                  setSigning(null);
                  toastSuccess("Noted as signed on paper.");
                }}
              >
                Signed on paper
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setSigning(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {showing && (
        <PdfDialog
          title={showing.title}
          build={() => agreementPdf(showing, station)}
          onClose={() => setShowing(null)}
        />
      )}
      {asking && (
        <Ask
          title={asking.title}
          yes={asking.yes}
          onNo={() => setAsking(null)}
          onYes={() => {
            asking.act();
            setAsking(null);
          }}
        >
          {asking.body}
        </Ask>
      )}
    </div>
  );
}

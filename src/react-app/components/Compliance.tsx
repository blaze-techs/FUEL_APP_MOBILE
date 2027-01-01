/* Compliance: what the station has to have, send in and check, and what is
 * missing today. Permits are in `compliance_documents`, deadlines that were met
 * in `compliance_done`, safety rounds in `safety_inspections`. */
import {
  CalendarClock,
  Check,
  Download,
  FileCheck,
  ListChecks,
  Pencil,
  Plus,
  Scale,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { useMemo, useState } from "react";
import ComplianceDocuments from "@/react-app/components/ComplianceDocuments";
import HsePermitToWorkLog from "@/react-app/components/HsePermitToWorkLog";
import SafetyInspectionLog from "@/react-app/components/SafetyInspectionLog";
import SearchableCountryDropdown from "@/react-app/components/SearchableCountryDropdown";
import SubTabBar from "@/react-app/components/SubTabBar";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { getComplianceConfig } from "@/react-app/config/compliance";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import {
  doneKey,
  dueList,
  standardDeadlines,
  type Deadline,
  type Done,
  type Due,
} from "@/react-app/lib/compliance-deadlines";
import {
  addCustomRequiredPermit,
  checkRequiredCoverage,
  COMPLIANCE_DOCS_KEY,
  CUSTOM_REQUIRED_PERMITS_KEY,
  computeDocStatus,
  daysUntilExpiry,
  mergeRequiredPermits,
  removeCustomRequiredPermit,
  type ComplianceDocument,
} from "@/react-app/lib/compliance-documents";
import { getDetectedCountryCode } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { switchToTab } from "@/react-app/lib/mpesa-integration-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

type View = "today" | "deadlines" | "documents" | "safety" | "rules";
interface Saved {
  done?: Record<string, Done>;
  custom?: Deadline[];
  hidden?: string[];
}
const list = <T,>(v: T[] | null | undefined): T[] =>
  Array.isArray(v) ? v.filter(Boolean) : [];
const nice = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const inDays = (n: number) =>
  n === 0
    ? "today"
    : n === 1
      ? "tomorrow"
      : n > 0
        ? `in ${n} days`
        : n === -1
          ? "1 day late"
          : `${-n} days late`;

export default function Compliance() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const home = (
    currentStation?.country ||
    getDetectedCountryCode() ||
    "KE"
  ).toUpperCase();
  const [view, setView] = useState<View>("today");
  useSubTabDeepLink("regional", setView);
  const [chosen, setChosen] = useState("");
  const country = chosen || home;
  const rules = useMemo(() => getComplianceConfig(country), [country]);
  const homeRules = useMemo(() => getComplianceConfig(home), [home]);
  const { data: rawDocs } = useCloudKV<ComplianceDocument[]>(
    COMPLIANCE_DOCS_KEY,
    stationId,
    [],
  );
  const { data: extra, setData: setExtra } = useCloudKV<string[]>(
    `${CUSTOM_REQUIRED_PERMITS_KEY}_${home.toLowerCase()}`,
    stationId,
    [],
  );
  const { data: saved, setData: setSaved } = useCloudKV<Saved>(
    "compliance_done",
    stationId,
    {},
  );
  const { data: rounds } = useCloudKV<
    Array<{ date: string; needsAction: boolean; resolved: boolean }>
  >("safety_inspections", stationId, []);
  const docs = list(rawDocs);
  const today = todayLocalISO();
  const required = useMemo(
    () => mergeRequiredPermits(homeRules.requiredPermits, list(extra)),
    [homeRules, extra],
  );
  const { missing } = checkRequiredCoverage(docs, required);
  const expired = docs.filter((d) => computeDocStatus(d).status === "expired");
  const soon = docs.filter((d) => computeDocStatus(d).status === "expiring");
  const deadlines = useMemo(
    () => [
      ...standardDeadlines(home).filter(
        (d) => !list(saved?.hidden).includes(d.id),
      ),
      ...list(saved?.custom),
    ],
    [home, saved],
  );
  const due = dueList(deadlines, saved?.done || {}, today);
  const openDue = due.filter((d) => !d.done);
  const late = openDue.filter((d) => d.days < 0);
  const near = openDue.filter((d) => d.days >= 0 && d.days <= 14);
  const safety = list(rounds).filter((r) => r.needsAction && !r.resolved);
  const lastRound = list(rounds)
    .map((r) => r.date)
    .sort()
    .pop();

  const finish = (d: Due, ref: string) =>
    setSaved((s) => ({
      ...(s || {}),
      done: {
        ...s?.done,
        [doneKey(d.deadline.id, d.at)]: {
          on: today,
          by: user?.name || user?.email || "",
          ...(ref.trim() && { ref: ref.trim() }),
        },
      },
    }));
  const undo = (d: Due) =>
    setSaved((s) => {
      const done = { ...s?.done };
      delete done[doneKey(d.deadline.id, d.at)];
      return { ...(s || {}), done };
    });

  const todo: Array<{
    key: string;
    bad: boolean;
    text: string;
    act: string;
    go: () => void;
  }> = [
    ...late.map((d) => ({
      key: doneKey(d.deadline.id, d.at),
      bad: true,
      text: `${d.deadline.name} was due on ${nice(d.at)}, ${inDays(d.days)}`,
      act: "Deadlines",
      go: () => setView("deadlines"),
    })),
    ...expired.map((d) => ({
      key: d.id,
      bad: true,
      text: `${d.name || d.permitType} ran out on ${nice(d.expiryDate)}`,
      act: "Renew",
      go: () => setView("documents"),
    })),
    ...missing.map((p) => ({
      key: p,
      bad: true,
      text: `No copy of: ${p}`,
      act: "Add it",
      go: () => setView("documents"),
    })),
    ...near.map((d) => ({
      key: doneKey(d.deadline.id, d.at),
      bad: false,
      text: `${d.deadline.name} is due ${inDays(d.days)}, ${nice(d.at)}`,
      act: d.deadline.tab && d.deadline.tab !== "regional" ? "Figures" : "Open",
      go: () =>
        d.deadline.tab && d.deadline.tab !== "regional"
          ? switchToTab(d.deadline.tab)
          : setView("deadlines"),
    })),
    ...soon.map((d) => ({
      key: d.id,
      bad: false,
      text: `${d.name || d.permitType} runs out ${inDays(daysUntilExpiry(d) ?? 0)}`,
      act: "Renew",
      go: () => setView("documents"),
    })),
    ...(safety.length
      ? [
          {
            key: "safety",
            bad: true,
            text: `${safety.length} safety ${safety.length === 1 ? "finding" : "findings"} to put right`,
            act: "Safety",
            go: () => setView("safety"),
          },
        ]
      : []),
    ...(!lastRound || lastRound < today.slice(0, 7)
      ? [
          {
            key: "round",
            bad: false,
            text: lastRound
              ? `Last safety round was on ${nice(lastRound)}`
              : "No safety round written down yet",
            act: "Safety",
            go: () => setView("safety"),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5" data-ux-surface="compliance">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <ShieldCheck
              size={24}
              className="text-amber-600 dark:text-amber-400"
            />
            Compliance
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {homeRules.country}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() =>
            downloadCsv(`compliance-${today}.csv`, [
              ["Kind", "What", "Status", "Date", "Number or issuer"],
              ...required.map((p) => [
                "Needed",
                p,
                missing.includes(p) ? "Missing" : "There",
              ]),
              ...docs.map((d) => [
                "Document",
                d.name || d.permitType,
                computeDocStatus(d).status,
                d.expiryDate,
                d.issuer,
              ]),
              ...due.map((d) => [
                "Deadline",
                d.deadline.name,
                d.done ? `Done on ${d.done.on}` : inDays(d.days),
                d.at,
                d.done?.ref,
              ]),
            ])
          }
        >
          <Download size={16} /> Everything as CSV
        </button>
      </div>
      <SubTabBar
        tabs={[
          { id: "today", label: "To do", icon: ListChecks },
          {
            id: "deadlines",
            label: late.length
              ? `Deadlines (${late.length} late)`
              : "Deadlines",
            icon: CalendarClock,
          },
          { id: "documents", label: "My Documents", icon: Upload },
          { id: "safety", label: "Safety & HSSE", icon: ShieldCheck },
          { id: "rules", label: "Country Rules", icon: Scale },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />

      {view === "today" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Documents there"
              value={`${required.length - missing.length} of ${required.length}`}
              tone={missing.length ? "warn" : "good"}
            />
            <Stat
              label="Ran out"
              value={expired.length}
              note={soon.length ? `${soon.length} soon` : undefined}
              tone={expired.length ? "bad" : "good"}
            />
            <Stat
              label="Deadlines late"
              value={late.length}
              note={near.length ? `${near.length} in 14 days` : undefined}
              tone={late.length ? "bad" : "good"}
            />
            <Stat
              label="Safety findings open"
              value={safety.length}
              tone={safety.length ? "bad" : "good"}
            />
          </div>
          <div className="card">
            {todo.length === 0 ? (
              <Empty>Nothing to do. All documents are there and valid.</Empty>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                {todo.map((t) => (
                  <li key={t.key} className="flex items-center gap-3 py-2">
                    <span
                      aria-label={t.bad ? "Now" : "Soon"}
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${t.bad ? "bg-red-600" : "bg-amber-500"}`}
                    />
                    <span className="min-w-0 flex-1 text-sm">{t.text}</span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={t.go}
                    >
                      {t.act}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {view === "deadlines" && (
        <Deadlines
          due={due}
          hidden={standardDeadlines(home).filter((d) =>
            list(saved?.hidden).includes(d.id),
          )}
          onDone={finish}
          onUndo={undo}
          onHide={(d) =>
            setSaved((s) =>
              d.custom
                ? {
                    ...(s || {}),
                    custom: list(s?.custom).filter((x) => x.id !== d.id),
                  }
                : { ...(s || {}), hidden: [...list(s?.hidden), d.id] },
            )
          }
          onShow={(id) =>
            setSaved((s) => ({
              ...(s || {}),
              hidden: list(s?.hidden).filter((x) => x !== id),
            }))
          }
          onSave={(d) =>
            setSaved((s) => ({
              ...(s || {}),
              custom: list(s?.custom).some((x) => x.id === d.id)
                ? list(s?.custom).map((x) => (x.id === d.id ? d : x))
                : [...list(s?.custom), d],
            }))
          }
        />
      )}

      {view === "documents" && (
        <>
          <RequiredList
            required={required}
            missing={missing}
            extra={list(extra)}
            onAdd={(p) => {
              const r = addCustomRequiredPermit(list(extra), p);
              if (!r.added) return toastError("It is in the list already.");
              setExtra(r.list);
            }}
            onRemove={(p) =>
              setExtra(removeCustomRequiredPermit(list(extra), p))
            }
          />
          <ComplianceDocuments
            requiredPermits={required}
            onAddRequiredPermit={(p) => {
              const r = addCustomRequiredPermit(list(extra), p);
              if (r.added) setExtra(r.list);
            }}
          />
        </>
      )}

      {view === "safety" && (
        <div className="space-y-4">
          <SafetyInspectionLog />
          <HsePermitToWorkLog />
        </div>
      )}

      {view === "rules" && (
        <div className="space-y-4">
          <div className="max-w-md">
            <Field label="Country">
              <SearchableCountryDropdown value={country} onChange={setChosen} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Tax office"
              value={rules.taxAuthorityShort}
              note={rules.taxAuthority}
            />
            <Stat
              label={rules.vatName}
              value={`${(rules.vatRate * 100).toFixed(1).replace(/\.0$/, "")}%`}
            />
            <Stat
              label="Fuel regulator"
              value={rules.fuelRegulatorShort}
              note={rules.fuelRegulator}
            />
            <Stat
              label="Tax receipts"
              value={rules.hasETR ? rules.etrName : "No machine needed"}
            />
          </div>
          <div className="grid items-start gap-4 md:grid-cols-2">
            <RuleList
              title="Documents a station needs"
              items={rules.requiredPermits}
            />
            <RuleList
              title="Every receipt shows"
              items={rules.receiptRequirements}
            />
            <RuleList
              title="Tax on fuel"
              items={rules.fuelTypes.map(
                (f) =>
                  `${f.localName}: ${f.taxRate ? `${(f.taxRate * 100).toFixed(1).replace(/\.0$/, "")}% ${rules.vatName}` : `no ${rules.vatName}`}`,
              )}
            />
            <RuleList
              title="Systems and filings"
              items={rules.complianceFeatures.map(
                (f) =>
                  `${f.name}: ${f.description}${f.required ? "" : " (not a must)"}`,
              )}
            />
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            For your information. Ask {rules.taxAuthorityShort} or{" "}
            {rules.fuelRegulatorShort} before you act on it: rules change.
          </p>
        </div>
      )}
    </div>
  );
}

function RuleList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="card">
      <h3 className="mb-2 font-semibold">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </section>
  );
}

function RequiredList({
  required,
  missing,
  extra,
  onAdd,
  onRemove,
}: {
  required: string[];
  missing: string[];
  extra: string[];
  onAdd: (p: string) => void;
  onRemove: (p: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <section className="card space-y-3">
      <h3 className="flex items-center gap-2 font-semibold">
        <FileCheck size={18} /> What the station needs (
        {required.length - missing.length} of {required.length})
      </h3>
      <ul className="grid gap-2 text-sm sm:grid-cols-2">
        {required.map((p) => (
          <li key={p} className="flex items-center gap-2">
            {missing.includes(p) ? (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-900">
                Missing
              </span>
            ) : (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
                There
              </span>
            )}
            <span className="flex-1">{p}</span>
            {extra.includes(p) && (
              <button
                type="button"
                className="p-1 text-red-600"
                aria-label={`Take ${p} off the list`}
                onClick={() => onRemove(p)}
              >
                <Trash2 size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onAdd(name.trim());
          setName("");
        }}
      >
        <input
          aria-label="Another document that is needed"
          placeholder="Another document that is needed"
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn btn-outline">
          Add
        </button>
      </form>
    </section>
  );
}

function Deadlines({
  due,
  hidden,
  onDone,
  onUndo,
  onHide,
  onShow,
  onSave,
}: {
  due: Due[];
  hidden: Deadline[];
  onDone: (d: Due, ref: string) => void;
  onUndo: (d: Due) => void;
  onHide: (d: Deadline) => void;
  onShow: (id: string) => void;
  onSave: (d: Deadline) => void;
}) {
  const [ref, setRef] = useState<Record<string, string>>({});
  const [form, setForm] = useState<Partial<Deadline> | null>(null);
  const open = due.filter((d) => !d.done);
  const done = due.filter((d) => d.done).reverse();
  return (
    <div className="space-y-4">
      <button
        type="button"
        className="btn btn-primary"
        onClick={() =>
          setForm(form ? null : { every: "month", day: 9, months: [12] })
        }
      >
        <Plus size={16} /> Add deadline
      </button>
      {form && (
        <form
          className="card space-y-3"
          aria-label="Deadline"
          onSubmit={(e) => {
            e.preventDefault();
            if (!form.name?.trim()) return toastError("Enter what it is.");
            const day = Number(form.day);
            if (!(day >= 1 && day <= 31))
              return toastError("Enter a day from 1 to 31.");
            onSave({
              every: "month",
              to: "",
              ...form,
              id: form.id || `own_${Date.now()}`,
              name: form.name.trim(),
              day,
              custom: true,
            });
            setForm(null);
            toastSuccess("Deadline saved.");
          }}
        >
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field label="What">
              <input
                className={inputClass}
                value={form.name || ""}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Goes to">
              <input
                className={inputClass}
                value={form.to || ""}
                onChange={(e) => setForm({ ...form, to: e.target.value })}
              />
            </Field>
            <Field label="How often">
              <select
                className={inputClass}
                value={form.every}
                onChange={(e) =>
                  setForm({
                    ...form,
                    every: e.target.value as Deadline["every"],
                    months: e.target.value === "quarter" ? [3, 6, 9, 12] : [12],
                  })
                }
              >
                <option value="month">Every month</option>
                <option value="quarter">Every three months</option>
                <option value="year">Every year</option>
              </select>
            </Field>
            {form.every === "year" && (
              <Field label="Month">
                <select
                  className={inputClass}
                  value={form.months?.[0]}
                  onChange={(e) =>
                    setForm({ ...form, months: [Number(e.target.value)] })
                  }
                >
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {new Date(2027, i, 1).toLocaleDateString("en-GB", {
                        month: "long",
                      })}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Day of the month">
              <input
                inputMode="numeric"
                className={inputClass}
                value={String(form.day ?? "")}
                onChange={(e) =>
                  setForm({ ...form, day: Number(e.target.value) || 0 })
                }
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save deadline
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="card">
        {open.length === 0 ? (
          <Empty>No open deadlines. Add the ones your station has.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {open.map((d) => {
              const key = doneKey(d.deadline.id, d.at);
              return (
                <li
                  key={key}
                  className="flex flex-wrap items-center gap-3 py-2"
                >
                  <span className="min-w-[12rem] flex-1">
                    <span className="font-medium">{d.deadline.name}</span>
                    <span className="block text-sm text-gray-600 dark:text-gray-300">
                      {[d.deadline.to, d.deadline.note]
                        .filter(Boolean)
                        .join(". ")}
                    </span>
                  </span>
                  <span
                    className={`text-sm ${d.days < 0 ? "font-semibold text-red-700 dark:text-red-400" : d.days <= 7 ? "font-semibold text-amber-800 dark:text-amber-300" : ""}`}
                  >
                    {nice(d.at)}, {inDays(d.days)}
                  </span>
                  {d.days <= 31 && (
                    <>
                      <input
                        aria-label={`Receipt number of ${d.deadline.name}`}
                        placeholder="Receipt no."
                        className={`${inputClass} !w-32`}
                        value={ref[key] || ""}
                        onChange={(e) =>
                          setRef({ ...ref, [key]: e.target.value })
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        aria-label={`${d.deadline.name} of ${d.at} is done`}
                        onClick={() => onDone(d, ref[key] || "")}
                      >
                        <Check size={14} /> Done
                      </button>
                    </>
                  )}
                  {d.deadline.custom && (
                    <button
                      type="button"
                      className="p-2"
                      aria-label={`Change ${d.deadline.name}`}
                      onClick={() => setForm(d.deadline)}
                    >
                      <Pencil size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`${d.deadline.name} is not for this station`}
                    title="Not for this station"
                    onClick={() => onHide(d.deadline)}
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {done.length > 0 && (
        <section className="card">
          <h3 className="mb-2 font-semibold">Done</h3>
          <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
            {done.map((d) => (
              <li
                key={doneKey(d.deadline.id, d.at)}
                className="flex items-center gap-3 py-2"
              >
                <span className="flex-1">
                  {d.deadline.name}, due {nice(d.at)}: done on{" "}
                  {nice(d.done!.on)}
                  {d.done!.ref && `, no. ${d.done!.ref}`}
                  {d.done!.by && `, by ${d.done!.by}`}
                </span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => onUndo(d)}
                >
                  Not done
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hidden.length > 0 && (
        <p className="text-sm">
          Left out:{" "}
          {hidden.map((d) => (
            <button
              key={d.id}
              type="button"
              className="mr-3 underline"
              onClick={() => onShow(d.id)}
            >
              {d.name}, put back
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

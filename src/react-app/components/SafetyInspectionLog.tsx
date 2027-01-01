/* Safety rounds: one walk round the station with the same questions every time.
 * What is not right becomes a finding, which stays open until it is put right.
 * Kept in `safety_inspections`. */
import { Check, ClipboardCheck, Download, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

interface Inspection {
  id: string;
  date: string;
  area: string;
  finding: string;
  needsAction: boolean;
  resolved: boolean;
  by?: string;
  resolvedOn?: string;
}
const ROUND: Array<[string, string]> = [
  ["Fire", "Extinguishers are in place, full and inside their date"],
  ["Fire", "Sand buckets are full and dry"],
  ["Fire", "No-smoking and switch-off-engine signs can be read"],
  ["Forecourt", "The emergency stop works and nothing stands in front of it"],
  ["Forecourt", "Hoses and nozzles have no cracks or drips"],
  ["Forecourt", "No fuel on the ground; the spill kit is complete"],
  ["Tanks", "Fill points are locked and marked with the right fuel"],
  ["Tanks", "Vent pipes are clear; the earthing point for tankers works"],
  ["Electricity", "No open wires; lights on the forecourt work"],
  ["People", "The first aid kit is complete"],
  ["People", "Workers wear their overalls and closed shoes"],
  ["Yard", "Drains and the oil interceptor are clean"],
];
const newId = () =>
  `si_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

export default function SafetyInspectionLog() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const { data, setData } = useCloudKV<Inspection[]>(
    "safety_inspections",
    currentStation?.id,
    [],
  );
  const items = useMemo(
    () => (Array.isArray(data) ? data.filter(Boolean) : []),
    [data],
  );
  const [round, setRound] = useState<Record<
    number,
    { ok: boolean; note: string }
  > | null>(null);
  const [single, setSingle] = useState({ area: "", finding: "" });
  const [all, setAll] = useState(false);
  const by = user?.name || user?.email || "";
  const today = todayLocalISO();
  const open = items.filter((i) => i.needsAction && !i.resolved);
  const rest = items
    .filter((i) => !i.needsAction || i.resolved)
    .sort((a, b) => b.date.localeCompare(a.date));

  const finish = () => {
    if (!round) return;
    const left = ROUND.length - Object.keys(round).length;
    if (left) return toastError(`${left} questions have no answer yet.`);
    const bad = ROUND.flatMap(([area, q], i) =>
      round[i].ok
        ? []
        : [
            {
              area,
              finding: `Not right: ${q}${round[i].note ? `. ${round[i].note}` : ""}`,
            },
          ],
    );
    setData((l) => [
      ...(l || []),
      {
        id: newId(),
        date: today,
        area: "Round",
        finding: `${ROUND.length - bad.length} of ${ROUND.length} right`,
        needsAction: false,
        resolved: false,
        by,
      },
      ...bad.map((b) => ({
        ...b,
        id: newId(),
        date: today,
        needsAction: true,
        resolved: false,
        by,
      })),
    ]);
    setRound(null);
    toastSuccess(
      bad.length
        ? `Round saved, ${bad.length} to put right.`
        : "Round saved. Everything is right.",
    );
  };

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <ClipboardCheck size={18} /> Safety rounds
        </h3>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-outline"
            disabled={!items.length}
            onClick={() =>
              downloadCsv(`safety-${today}.csv`, [
                [
                  "Day",
                  "Area",
                  "Finding",
                  "To put right",
                  "Put right on",
                  "By",
                ],
                ...items.map((i) => [
                  i.date,
                  i.area,
                  i.finding,
                  i.needsAction ? (i.resolved ? "Done" : "Open") : "",
                  i.resolvedOn,
                  i.by,
                ]),
              ])
            }
          >
            <Download size={16} /> CSV
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setRound(round ? null : {})}
          >
            {round ? "Stop" : "Start a round"}
          </button>
        </div>
      </div>
      {round && (
        <div className="space-y-2">
          {ROUND.map(([area, q], i) => (
            <div
              key={q}
              className="rounded-lg border border-gray-200 p-2 text-sm dark:border-gray-700"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-[12rem] flex-1">
                  {q}
                  <span className="block text-xs text-gray-600 dark:text-gray-300">
                    {area}
                  </span>
                </span>
                {([true, false] as const).map((ok) => (
                  <label key={String(ok)} className="flex items-center gap-1">
                    <input
                      type="radio"
                      name={`q${i}`}
                      checked={round[i]?.ok === ok}
                      onChange={() =>
                        setRound({
                          ...round,
                          [i]: { ok, note: round[i]?.note || "" },
                        })
                      }
                    />
                    {ok ? "Right" : "Not right"}
                  </label>
                ))}
              </div>
              {round[i]?.ok === false && (
                <input
                  aria-label={`What is wrong: ${q}`}
                  placeholder="What is wrong"
                  className={`${inputClass} mt-2`}
                  value={round[i].note}
                  onChange={(e) =>
                    setRound({
                      ...round,
                      [i]: { ok: false, note: e.target.value },
                    })
                  }
                />
              )}
            </div>
          ))}
          <button type="button" className="btn btn-primary" onClick={finish}>
            Save round
          </button>
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        aria-label="Finding"
        onSubmit={(e) => {
          e.preventDefault();
          if (!single.area.trim() || !single.finding.trim())
            return toastError("Enter where and what.");
          setData((l) => [
            ...(l || []),
            {
              id: newId(),
              date: today,
              area: single.area.trim(),
              finding: single.finding.trim(),
              needsAction: true,
              resolved: false,
              by,
            },
          ]);
          setSingle({ area: "", finding: "" });
        }}
      >
        <Field label="Where" className="w-36">
          <input
            className={inputClass}
            value={single.area}
            onChange={(e) => setSingle({ ...single, area: e.target.value })}
          />
        </Field>
        <Field label="What is not right" className="min-w-[12rem] flex-1">
          <input
            className={inputClass}
            value={single.finding}
            onChange={(e) => setSingle({ ...single, finding: e.target.value })}
          />
        </Field>
        <button type="submit" className="btn btn-outline">
          <Plus size={16} /> Write down
        </button>
      </form>
      {open.length === 0 ? (
        <Empty>Nothing to put right.</Empty>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {open.map((i) => (
            <li key={i.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{i.area}</span>: {i.finding}
                <span className="block text-gray-600 dark:text-gray-300">
                  {[i.date, i.by].filter(Boolean).join(", ")}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                aria-label={`Put right: ${i.finding}`}
                onClick={() =>
                  setData((l) =>
                    (l || []).map((x) =>
                      x.id === i.id
                        ? { ...x, resolved: true, resolvedOn: today }
                        : x,
                    ),
                  )
                }
              >
                <Check size={14} /> Put right
              </button>
              <button
                type="button"
                className="p-2 text-red-600"
                aria-label={`Delete the finding ${i.finding}`}
                onClick={() =>
                  setData((l) => (l || []).filter((x) => x.id !== i.id))
                }
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {rest.length > 0 && (
        <div className="text-sm">
          <h4 className="mb-1 font-semibold">Before</h4>
          <ul className="space-y-1">
            {rest.slice(0, all ? undefined : 8).map((i) => (
              <li key={i.id}>
                {i.date}, {i.area}: {i.finding}
                {i.resolved &&
                  `, put right${i.resolvedOn ? ` on ${i.resolvedOn}` : ""}`}
              </li>
            ))}
          </ul>
          {rest.length > 8 && !all && (
            <button
              type="button"
              className="mt-1 underline"
              onClick={() => setAll(true)}
            >
              Show all {rest.length}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

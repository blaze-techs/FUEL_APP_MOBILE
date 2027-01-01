import {
  Fragment,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { FileUp, Loader2, Undo2, X } from "lucide-react";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { fmt } from "@/react-app/lib/shift-close";
import {
  planBatch,
  splitBatch,
  type BatchChoice,
  type BatchItem,
  type SplitResult,
} from "@/react-app/lib/shift-batch";
import { FORMAT_LABELS, longShift } from "@/react-app/lib/shift-formats";
import { toastSuccess } from "@/react-app/lib/toast";

interface ReadFile {
  id: number;
  name: string;
  text: string;
  error?: string;
}

/** What was pasted survives a look at another tab. */
let kept: { station: string; text: string; files: ReadFile[] } = {
  station: "",
  text: "",
  files: [],
};

const ACCEPT = ".txt,.csv,.xlsx,.xls,.pdf,text/plain,image/*";

async function textOf(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (/\.(xlsx|xls|csv)$/.test(name)) {
    const XLSX = await import("xlsx");
    const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
    return book.SheetNames.map((s) =>
      XLSX.utils.sheet_to_csv(book.Sheets[s], { FS: "\t", blankrows: false }),
    ).join("\n\n");
  }
  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    const { extractPdfLines, ocrPdf } =
      await import("@/react-app/lib/ocr-service");
    const text = await extractPdfLines(file, 60);
    // A scanned PDF has pictures instead of text.
    return /\d/.test(text) ? text : ocrPdf(file);
  }
  if (file.type.startsWith("image/")) {
    const { ocrImage } = await import("@/react-app/lib/ocr-service");
    return ocrImage(file);
  }
  return file.text();
}

const STATUS: Record<BatchItem["status"], [string, string]> = {
  new: [
    "New",
    "bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100",
  ],
  same: [
    "Already saved",
    "bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
  ],
  different: [
    "Saved with other figures",
    "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  ],
  blocked: [
    "Cannot be saved",
    "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100",
  ],
};

const show = (v: number | null) => (v === null ? "not written" : fmt(v));

function Choice({
  item,
  onChoose,
}: {
  item: BatchItem;
  onChoose: (c: BatchChoice) => void;
}) {
  const options: Array<[BatchChoice, string]> =
    item.status === "different"
      ? [
          ["saved", "Keep saved"],
          ["new", "Use new"],
        ]
      : [
          ["new", "Add"],
          ["saved", "Leave out"],
        ];
  return (
    <div
      role="radiogroup"
      aria-label={`${longShift(item.key)}: which to keep`}
      className="flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-600"
    >
      {options.map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={item.choice === value}
          onClick={() => onChoose(value)}
          className={`min-h-11 flex-1 whitespace-nowrap px-3 py-2 text-sm font-semibold ${
            item.choice === value
              ? "bg-amber-500 text-gray-950"
              : "bg-white text-gray-700 dark:bg-gray-900 dark:text-gray-200"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ShiftRow({
  item,
  onChoose,
}: {
  item: BatchItem;
  onChoose: (c: BatchChoice) => void;
}) {
  const [name, tone] = STATUS[item.status];
  const main = item.differences.filter((d) => !/^No\./.test(d.label));
  const nozzles = item.differences.filter((d) => /^No\./.test(d.label));
  const table = (rows: BatchItem["differences"]) => (
    // Not a <table>: the app gives those a minimum width that hides the
    // figures on a phone.
    <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-sm tabular-nums">
      <dt className="font-semibold">Differs</dt>
      <dd className="text-right font-semibold">Saved</dd>
      <dd className="text-right font-semibold">New</dd>
      {rows.map((d) => (
        <Fragment key={d.label}>
          <dt>{d.label}</dt>
          <dd className="text-right">{show(d.saved)}</dd>
          <dd className="text-right">{show(d.next)}</dd>
        </Fragment>
      ))}
    </dl>
  );
  return (
    <li
      data-shift={item.key}
      data-status={item.status}
      className="space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">{longShift(item.key)}</p>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {item.from.join(", ")}
          </p>
          {item.record && (
            <p className="text-sm tabular-nums">
              {fmt(item.total)} Ksh
              {item.litres > 0 && `, ${fmt(item.litres)} L`}
              {item.kind === "totals" && ", totals only"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${tone}`}
          >
            {name}
          </span>
          {(item.status === "new" || item.status === "different") && (
            <Choice item={item} onChoose={onChoose} />
          )}
        </div>
      </div>
      {item.errors.length > 0 && (
        <ul className="ml-5 list-disc text-sm text-red-700 dark:text-red-300">
          {item.errors.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {item.status !== "same" && item.warnings.length > 0 && (
        <ul className="ml-5 list-disc text-sm text-amber-800 dark:text-amber-200">
          {item.warnings.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {item.status === "different" && (
        <>
          {main.length > 0 && table(main)}
          {nozzles.length > 0 && (
            <details open={!main.length}>
              <summary className="cursor-pointer text-sm font-semibold">
                {nozzles.length} nozzle readings differ
              </summary>
              {table(nozzles)}
            </details>
          )}
        </>
      )}
    </li>
  );
}

/** Manual Entry for many reports at once. */
export default function BatchEntry({ stationId }: { stationId: string }) {
  const { state, dispatch } = useFuel();
  const { user } = useAuth();
  const mine = kept.station === stationId ? kept : null;
  const [text, setText] = useState(mine?.text ?? "");
  const [files, setFiles] = useState<ReadFile[]>(mine?.files ?? []);
  const [reading, setReading] = useState(0);
  const [month, setMonth] = useState("");
  const [choices, setChoices] = useState<Record<string, BatchChoice>>({});
  const [done, setDone] = useState<{
    /** The records as they were, to put them back. */
    before: Record<string, any>;
    after: Record<string, any>;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(Date.now());

  useEffect(() => {
    kept = { station: stationId, text, files };
  }, [stationId, text, files]);

  // Another station is another set of shifts.
  const station = useRef(stationId);
  useEffect(() => {
    if (station.current === stationId) return;
    station.current = stationId;
    setText("");
    setFiles([]);
    setChoices({});
    setDone(null);
  }, [stationId]);

  const history = state.salesHistory;
  const latest = useRef(history);
  latest.current = history;
  const typed = useDeferredValue(text);
  const parts = useMemo<SplitResult>(() => {
    const all = [
      splitBatch(typed),
      ...files.map((f) => splitBatch(f.text, f.name)),
    ];
    return {
      reports: all.flatMap((x) => x.reports),
      months: all.flatMap((x) => x.months),
      problems: all.flatMap((x) => x.problems),
    };
  }, [typed, files]);
  const by = user?.name || user?.email || "Unknown";
  const plan = useMemo(
    () =>
      planBatch(parts, {
        history,
        month: month || undefined,
        choices,
        by,
        at: new Date().toISOString(),
      }),
    [parts, history, month, choices, by],
  );
  const waiting = text !== typed || reading > 0;
  const count = (s: BatchItem["status"]) =>
    plan.items.filter((i) => i.status === s).length;
  const ready = plan.items.filter((i) => i.choice === "new");
  const differing = plan.items.filter((i) => i.status === "different");

  const addFiles = async (list: File[]) => {
    setReading((n) => n + list.length);
    for (const file of list) {
      const id = nextId.current++;
      let read: ReadFile;
      try {
        read = { id, name: file.name, text: await textOf(file) };
        const found = splitBatch(read.text, file.name);
        if (!found.reports.length && !found.months.length)
          read.error = "No report was found in it.";
      } catch (e) {
        read = { id, name: file.name, text: "", error: (e as Error).message };
      }
      setFiles((f) => [...f, read]);
      setReading((n) => n - 1);
    }
  };

  const write = (change: Record<string, any>) => {
    const now = { ...(latest.current || {}) };
    for (const [key, record] of Object.entries(change))
      if (record === undefined) delete now[key];
      else now[key] = record;
    dispatch({ type: "SET_SALES_HISTORY", payload: now });
    // The single form may have one of these shifts open.
    if (`${state.salesDate}_${state.shift}` in change)
      dispatch({ type: "SET_SALES_DATE", payload: state.salesDate });
  };
  const save = () => {
    const after = Object.fromEntries(ready.map((i) => [i.key, i.record]));
    const before = Object.fromEntries(
      ready.map((i) => [i.key, latest.current?.[i.key]]),
    );
    write(after);
    setDone({ before, after });
    setText("");
    setFiles([]);
    setChoices({});
    toastSuccess(
      `${ready.length} shift${ready.length === 1 ? "" : "s"} saved.`,
    );
  };
  const undo = () => {
    if (!done) return;
    // A till sale made since the save stays.
    write(
      Object.fromEntries(
        Object.entries(done.before).map(([key, old]) => {
          const posSales = latest.current?.[key]?.posSales;
          return [key, old && posSales ? { ...old, posSales } : old];
        }),
      ),
    );
    setDone(null);
    toastSuccess("The batch was taken back.");
  };

  return (
    <section className="card space-y-4" data-section="batch-entry">
      <div>
        <h2 className="text-xl font-bold">Batch entry</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Paste or upload as many reports as you like, in any order:{" "}
          {Object.values(FORMAT_LABELS).join(", ")}. Each shift is read on its
          own and nothing is saved until you press Save.
        </p>
      </div>

      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setDone(null);
        }}
        rows={8}
        aria-label="Reports to add"
        placeholder="Paste the reports from WhatsApp here, one after the other"
        className="w-full rounded-lg border border-gray-300 bg-white p-3 font-mono text-sm dark:border-gray-600 dark:bg-gray-900"
      />
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          aria-label="Report files"
          onChange={(e) => {
            const list = [...(e.target.files || [])];
            e.target.value = "";
            setDone(null);
            void addFiles(list);
          }}
        />
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => input.current?.click()}
        >
          <FileUp size={16} /> Upload files
        </button>
        {(text || files.length > 0) && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setText("");
              setFiles([]);
              setChoices({});
            }}
          >
            Clear
          </button>
        )}
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Text, WhatsApp export, PDF, Excel or a screenshot of a report. For
          notebook photos use Close Shift.
        </p>
      </div>
      {files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <span className="min-w-0 break-all">{f.name}</span>
              {f.error && (
                <span className="text-red-700 dark:text-red-300">
                  {f.error}
                </span>
              )}
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                className="rounded p-2 text-gray-600 dark:text-gray-300"
                onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))}
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {reading > 0 && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <Loader2 size={16} className="animate-spin" /> Reading {reading} file
          {reading === 1 ? "" : "s"}
        </p>
      )}

      {plan.needsMonth && (
        <label className="block rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
          A monthly table does not say its month. Which month is it?
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="mt-2 block rounded-lg border border-gray-300 bg-white p-2 text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
          />
        </label>
      )}
      {plan.problems.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
          <p className="font-semibold">Look at these in the reports</p>
          <ul className="ml-5 list-disc">
            {plan.problems.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {!waiting &&
        typed.trim() &&
        !plan.items.length &&
        !plan.needsMonth &&
        !plan.problems.length && (
          <p role="status" className="text-sm">
            No report was found in this text. Each report needs its date and Day
            or Night above it, such as 30th December 2026 Day.
          </p>
        )}

      {plan.items.length > 0 && (
        <>
          <p role="status" className="font-semibold">
            {plan.items.length} shift{plan.items.length === 1 ? "" : "s"} found:{" "}
            {(["new", "different", "same", "blocked"] as const)
              .filter(count)
              .map((s) => `${count(s)} ${STATUS[s][0].toLowerCase()}`)
              .join(", ")}
            .
          </p>
          {differing.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>For all {differing.length} that differ:</span>
              {(
                [
                  ["saved", "Keep saved"],
                  ["new", "Use new"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="btn btn-outline"
                  onClick={() =>
                    setChoices((c) => ({
                      ...c,
                      ...Object.fromEntries(
                        differing.map((i) => [i.key, value]),
                      ),
                    }))
                  }
                >
                  {label} for all
                </button>
              ))}
            </div>
          )}
          <ul className="space-y-2">
            {plan.items.map((i) => (
              <ShiftRow
                key={i.key}
                item={i}
                onChoose={(c) => setChoices((x) => ({ ...x, [i.key]: c }))}
              />
            ))}
          </ul>
          <button
            type="button"
            className="btn btn-primary w-full justify-center py-3 text-base sm:w-auto"
            disabled={!ready.length || waiting}
            onClick={save}
          >
            {ready.length
              ? `Save ${ready.length} shift${ready.length === 1 ? "" : "s"}`
              : "Nothing to save"}
          </button>
        </>
      )}

      {done && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-green-50 p-3 text-sm text-green-900 dark:bg-green-900/30 dark:text-green-100"
        >
          <p>
            Saved: {Object.keys(done.after).map(longShift).join(", ")}. They are
            in History, the reports and the dashboard.
          </p>
          <button type="button" className="btn btn-outline" onClick={undo}>
            <Undo2 size={16} /> Undo
          </button>
        </div>
      )}
    </section>
  );
}

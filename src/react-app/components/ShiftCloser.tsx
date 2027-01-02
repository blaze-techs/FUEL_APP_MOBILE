/**
 * Close a shift from a photo of the notebook.
 *
 * Photo in, Combined Format out. The AI only reads the page; the rules in
 * lib/shift-close.ts do the sums, and nothing is saved before the operator has
 * seen every figure here and closed the shift.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import ShiftFormats from "@/react-app/components/ShiftFormats";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { getFuelLabel } from "@/react-app/config/pricing";
import { shiftForTime } from "@/react-app/lib/dates";
import { readShiftNotebook } from "@/react-app/lib/gemini-vision-ocr";
import { readPrivateFile } from "@/react-app/lib/private-files";
import {
  addNozzle,
  areDifferentShifts,
  closeShift,
  draftFromPages,
  draftFromRecord,
  emptyDraft,
  fmt,
  isFinalised,
  mergeRead,
  monthReport,
  nextShift,
  nozzlesFromPage,
  setBlock,
  shiftOrder,
  shiftRecord,
  shiftWithTops,
  shiftsBefore,
  stationNozzles,
  title,
  withPreviousTops,
  type AuditEntry,
  type Flag,
  type Nozzle,
  type NozzleLine,
  type NozzleResult,
  type PageReading,
  type ShiftDraft,
} from "@/react-app/lib/shift-close";
import { longShift, monthName } from "@/react-app/lib/shift-formats";
import { withSavedMoney } from "@/react-app/lib/shift-batch";
import {
  applyMessage,
  nozzlesToStart,
  parseMonthTable,
  parseShiftName,
} from "@/react-app/lib/shift-message";
import {
  createShiftPhotoThumbnail,
  loadOriginalShiftPhotos,
  saveOriginalShiftPhotos,
  uploadShiftPhotos,
} from "@/react-app/lib/shift-photos";
import { useStaff } from "@/react-app/hooks/useStaff";
import { advanceName, isAdvance, whoIs } from "@/react-app/lib/sales-advances";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

type Shift = "Day" | "Night";

const field =
  "w-full min-w-0 rounded-lg border border-gray-300 bg-white !px-1.5 py-2 text-right tabular-nums text-gray-900 disabled:bg-gray-100 disabled:text-gray-700 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:disabled:bg-gray-800 dark:disabled:text-gray-300";
const doubtful = "!border-amber-500 !bg-amber-50 dark:!bg-amber-900/30";

/** A figure that can be typed with commas and is shown with them. */
function Figure({
  value,
  onChange,
  label,
  mark,
  placeholder,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  label: string;
  mark?: boolean;
  placeholder?: string;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  const shown =
    typing ??
    (value === null || value === undefined
      ? ""
      : Number.isInteger(value)
        ? value.toLocaleString("en-US")
        : fmt(value));
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={shown}
      placeholder={placeholder}
      className={`${field} ${mark ? doubtful : ""}`}
      onChange={(e) => {
        const raw = e.target.value;
        setTyping(raw);
        const clean = raw.replace(/[,\s]/g, "");
        if (clean === "") onChange(null);
        else if (/^-?\d*\.?\d*$/.test(clean) && Number.isFinite(Number(clean)))
          onChange(Number(clean));
      }}
      onBlur={() => setTyping(null)}
    />
  );
}

/** Whose pay an advance comes off. Choosing writes the name in the expense. */
function AdvanceFor({
  words,
  people,
  locked,
  onPick,
}: {
  words: string;
  people: Array<{ key: string; name: string }>;
  locked: boolean;
  onPick: (name: string) => void;
}) {
  const found = whoIs(advanceName(words), people);
  const name = found?.sure && people.find((p) => p.key === found.key)?.name;
  if (name)
    return (
      <span className="text-xs text-emerald-700 dark:text-emerald-400">
        For the pay of {name}, once it is approved in Payroll
      </span>
    );
  if (locked || !people.length) return null;
  return (
    <select
      aria-label={`Whose advance is "${words}"?`}
      className="mt-1 w-full rounded border border-amber-400 bg-white px-2 py-1 text-xs dark:bg-gray-700"
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value)}
    >
      <option value="">Whose advance is it?</option>
      {people.map((p) => (
        <option key={p.key} value={p.name}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

const FLAG_STYLE: Record<Flag["level"], string> = {
  error:
    "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-900/30 dark:text-red-100",
  warn: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100",
  ask: "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-100",
  info: "border-gray-200 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200",
};
const FLAG_ICON = {
  error: XCircle,
  warn: AlertTriangle,
  ask: Info,
  info: Info,
} as const;

const STATUS: Record<NozzleResult["status"], string> = {
  sold: "Sold",
  reading_only: "Reading only, not counted",
  carried: "Not on the page, carried forward",
  no_reading: "No reading yet",
  error: "Needs correction",
};

const DRAFT_KEY = "fuelpro_shift_draft";
interface StoredDraft {
  draft: ShiftDraft;
  conflicts: string[];
}
/** An unfinished review survives a closed tab. Only a convenience. */
function storedDraft(id: string): StoredDraft | null {
  try {
    const all = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}");
    return all[id] ?? null;
  } catch {
    return null;
  }
}
function storeDraft(id: string, value: StoredDraft | null) {
  try {
    // One unfinished shift at a time is enough.
    if (value) localStorage.setItem(DRAFT_KEY, JSON.stringify({ [id]: value }));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* private window or full storage */
  }
}

/** The shift someone most likely wants to close now. */
function likelyShift(history: Record<string, any> | undefined): string {
  const now = shiftForTime(new Date());
  const current = `${now.date}_${now.shift}`;
  const latest = shiftsBefore(history, nextShift(current))[0];
  if (!latest) return current;
  const next = nextShift(latest);
  return shiftOrder(next) <= shiftOrder(current) ? next : latest;
}

export default function ShiftCloser({
  stationId,
  prices,
  fuels,
  openKey,
  handed,
  onOpenMonth,
}: {
  stationId?: string;
  prices: Record<string, number>;
  fuels: string[];
  openKey: string | null;
  /** Notebook photos uploaded on another screen. */
  handed?: { id: string; files: File[] } | null;
  onOpenMonth: () => void;
}) {
  const { state, dispatch } = useFuel();
  const { user } = useAuth();
  const { isOwner, isManager } = usePermissions();
  const history = state.salesHistory;
  const { staff } = useStaff();
  const people = useMemo(
    () =>
      staff
        .filter((m) => m.status !== "suspended")
        .map((m) => ({ key: m.key, name: m.name })),
    [staff],
  );
  const [picked, setPicked] = useState<string | null>(openKey);
  const key = picked ?? likelyShift(history);
  const [date, shift] = key.split("_") as [string, Shift];
  const draftId = `${stationId || "station"}:${key}`;
  // Totals pasted from a monthly table are no shift to open.
  const saved = history?.[key];
  const entry = saved?.totalsOnly ? undefined : saved;
  const locked = isFinalised(entry);

  // Set only once something was changed here; until then the saved record, or
  // an empty shift, is shown as it is (it can still be arriving from the cloud).
  const [work, setWork] = useState<{ id: string; data: StoredDraft } | null>(
    null,
  );
  const mine = work?.id === draftId ? work.data : null;
  const base = useMemo<StoredDraft>(() => {
    const kept = locked ? null : storedDraft(draftId);
    if (kept) return kept;
    return {
      conflicts: [],
      draft: entry
        ? draftFromRecord(entry, history)
        : withSavedMoney(
            emptyDraft(date, shift, stationNozzles(history, key)),
            saved,
          ),
    };
  }, [draftId, entry, saved, history, date, shift, key, locked]);
  const { draft: raw, conflicts } = mine ?? base;
  const draft = useMemo(
    () => (locked ? raw : withPreviousTops(raw, history)),
    [raw, history, locked],
  );
  const result = useMemo(
    () => closeShift(draft, { history, prices, conflicts }),
    [draft, history, prices, conflicts],
  );
  const change = (next: ShiftDraft, notes = conflicts) => {
    const data = { draft: next, conflicts: notes };
    setWork({ id: draftId, data });
    storeDraft(draftId, data);
  };
  const changeNozzle = (id: string, patch: Partial<NozzleLine>) =>
    change({
      ...draft,
      nozzles: draft.nozzles.map((n) =>
        n.id === id
          ? {
              ...n,
              ...patch,
              // A figure the operator typed is no longer doubtful.
              uncertain: n.uncertain.filter((f) => !(f in patch)),
            }
          : n,
      ),
    });

  /* Photos ----------------------------------------------------------- */
  const [photos, setPhotos] = useState<{ key: string; files: File[] }>({
    key,
    files: [],
  });
  const files = useMemo(
    () => (photos.key === key ? photos.files : []),
    [photos, key],
  );
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    if (files.length) {
      const made = files.map((f) => URL.createObjectURL(f));
      setUrls(made);
      return () => made.forEach((u) => URL.revokeObjectURL(u));
    }
    setUrls([]);
    let live = true;
    let made: string[] = [];
    const paths: string[] = entry?.shiftClose?.photos || [];
    void (async () => {
      let blobs: Blob[] = [];
      try {
        blobs = (await loadOriginalShiftPhotos(key)).map((p) => p.file);
      } catch {
        /* not on this device */
      }
      if (!blobs.length && paths.length)
        blobs = await Promise.all(paths.map(readPrivateFile)).catch(() => []);
      if (!live) return;
      made = blobs.map((b) => URL.createObjectURL(b));
      setUrls(
        made.length
          ? made
          : (entry?.photoThumbnails || []).map((t: any) => t.dataUrl),
      );
    })();
    return () => {
      live = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [files, key, entry?.shiftClose?.photos, entry?.photoThumbnails]);
  const [zoom, setZoom] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const addFiles = (list: FileList | null) => {
    const images = Array.from(list || []).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (images.length) setPhotos({ key, files: [...files, ...images] });
  };

  const taken = useRef("");
  useEffect(() => {
    if (!handed || handed.id === taken.current) return;
    taken.current = handed.id;
    setPhotos({ key, files: handed.files });
  }, [handed, key]);

  /* Reading ----------------------------------------------------------- */
  /** Photos already read. Each is read once, so corrections are not undone. */
  const [done, setDone] = useState<File[]>([]);
  const unread = files.filter((f) => !done.includes(f));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);

  const generate = async () => {
    setError(null);
    setSaid([]);
    // A message may name the shift: "( 30th December 2026 Day )".
    const named = parseShiftName(message);
    const target = named ? `${named.date}_${named.shift}` : key;
    const other = target !== key;
    if (other && isFinalised(history?.[target])) {
      setError(
        `${longShift(target)} is already closed. Open it and choose Correct this shift.`,
      );
      setPicked(target);
      return;
    }
    const [tDate, tShift] = target.split("_") as [string, Shift];
    let next: ShiftDraft = other
      ? history?.[target] && !history[target].totalsOnly
        ? draftFromRecord(history[target], history)
        : emptyDraft(tDate, tShift, stationNozzles(history, target))
      : draft;
    let notes = other ? [] : conflicts;
    setBusy(true);
    try {
      if (unread.length) {
        const pages: PageReading[] = await Promise.all(
          unread.map((f) => readShiftNotebook(f)),
        );
        if (
          pages.every(
            (p) =>
              !p.blocks.length &&
              p.totalSales === null &&
              p.cash === null &&
              !p.tills.length &&
              !p.expenses.length &&
              Object.values(p.dips).every((d) => d === null),
          )
        )
          throw new Error(
            "Nothing could be read from the photo. Take it again in good light, with the whole page flat and in the picture.",
          );
        if (areDifferentShifts(pages))
          throw new Error(
            "These photos show different shifts. Close one shift at a time: keep only the photos of this shift.",
          );
        // The very first page: nothing is saved to recognise its nozzles by.
        if (!next.nozzles.length && pages[0].blocks.length) {
          const first = nozzlesFromPage(pages, fuels[0] || "petrol");
          next = first.nozzles.reduce(addNozzle, next);
          pages[0] = { ...pages[0], blocks: first.blocks };
          notes = [
            ...notes,
            "No earlier shift is saved, so the nozzles are numbered in the order of the page. Check each one's number and fuel. They are remembered from now on.",
          ];
        }
        const read = draftFromPages(tDate, tShift, next.nozzles, pages);
        const merged = mergeRead(next, read.draft);
        next = merged.draft;
        notes = [...notes, ...read.conflicts, ...merged.conflicts];
        const same = shiftWithTops(history, read.draft);
        if (same)
          notes = [
            ...notes,
            `These readings are already saved for ${longShift(same)}. Is this the right photo for ${longShift(target)}?`,
          ];
        const onPage = pages.find((p) => p.date && p.shift);
        if (onPage && `${onPage.date}_${onPage.shift}` !== target)
          notes = [
            ...notes,
            `The page is dated ${longShift(`${onPage.date}_${onPage.shift}`)}, but this is ${longShift(target)}.`,
          ];
      }
      setDone((d) => [...d, ...unread]);
      if (message.trim()) {
        if (!next.nozzles.length)
          for (const n of nozzlesToStart(message, target))
            next = addNozzle(next, n);
        const typed = applyMessage(next, message);
        next = typed.draft;
        setSaid([
          ...typed.applied,
          ...typed.ignored.map((l) => `Not understood: ${l}`),
          ...(parseMonthTable(message, target.slice(0, 7)).rows.length > 1
            ? [
                "The monthly table was not saved: paste it under Monthly Report to fill in earlier shifts",
              ]
            : []),
        ]);
      }
      if (other) {
        setPicked(target);
        setPhotos({ key: target, files });
      }
      const id = `${stationId || "station"}:${target}`;
      const data = { draft: next, conflicts: notes };
      setWork({ id, data });
      storeDraft(id, data);
      setMessage("");
      window.setTimeout(
        () =>
          resultRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          }),
        50,
      );
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setError(
        /not configured/i.test(text)
          ? "The photo reader has no key yet. Add GEMINI_API_KEY in Vercel and redeploy (OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY or QWEN_API_KEY also work), or type the readings below."
          : `${text} You can also type the figures below.`,
      );
    } finally {
      setBusy(false);
    }
  };

  /* Closing ----------------------------------------------------------- */
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const by = user?.name || user?.email || "Unknown";

  // Read when saving, not when the button was pressed: a sale can be rung up at
  // the till while the photo is still uploading.
  const latest = useRef(history);
  useEffect(() => {
    latest.current = history;
  }, [history]);
  const save = (make: (now: any) => any) => {
    const now = latest.current || {};
    dispatch({
      type: "SET_SALES_HISTORY",
      payload: { ...now, [key]: make(now[key]) },
    });
    // The manual form shows the same shift.
    dispatch({ type: "SET_SALES_DATE", payload: date });
    dispatch({ type: "SET_SHIFT", payload: shift });
  };

  const finalise = async () => {
    if (!result.canFinalise) return;
    setSaving(true);
    let paths: string[] = [];
    let thumbnails: unknown[] = [];
    if (files.length) {
      await saveOriginalShiftPhotos(
        key,
        files,
        files.map(() => 0),
      ).catch(() => {});
      try {
        paths = await uploadShiftPhotos(key, files);
      } catch {
        // Offline: keep a small picture inside the record instead.
        thumbnails = await Promise.all(
          files.map((f) => createShiftPhotoThumbnail(f, 0)),
        ).catch(() => []);
      }
    }
    save((now) =>
      shiftRecord(draft, result, {
        existing: now,
        prices,
        by,
        at: new Date().toISOString(),
        photos: paths,
        thumbnails,
      }),
    );
    storeDraft(draftId, null);
    setWork(null);
    setPhotos({ key, files: [] });
    setPicked(key);
    setSaid([]);
    setSaving(false);
    toastSuccess(`${longShift(key)} is closed.`);
  };

  const reopen = () => {
    const why = (reason || "").trim();
    if (!why) return;
    save((now) => ({
      ...now,
      shiftClose: {
        ...now.shiftClose,
        reopened: { at: new Date().toISOString(), by, reason: why },
      },
    }));
    setReason(null);
  };

  /* First use --------------------------------------------------------- */
  const [setup, setSetup] = useState("");
  const startFrom = () => {
    const list = nozzlesToStart(setup, key);
    if (!list.length) {
      toastError(
        "No nozzles found. Paste a whole Combined Format or Nozzle Reading Format.",
      );
      return;
    }
    const ready = list.reduce(addNozzle, { ...draft, nozzles: [] });
    const own = parseShiftName(setup);
    // The report of this very shift fills it in as well.
    change(
      own && `${own.date}_${own.shift}` === key
        ? applyMessage(ready, setup).draft
        : ready,
    );
    setSetup("");
    toastSuccess(`${list.length} nozzles added.`);
  };
  const addBlankNozzle = () => {
    const no = draft.nozzles.reduce((m, n) => Math.max(m, n.no), 0) + 1;
    const n: Nozzle = {
      id: `N${no}-${Date.now().toString(36)}`,
      no,
      fuel: fuels[0] || "petrol",
      name: `No.${no}`,
      lastKsh: null,
      lastL: null,
      lastKey: null,
    };
    change(addNozzle(draft, n));
  };

  const month = monthReport(history, key.slice(0, 7), key);
  const flags = locked
    ? result.flags.filter((f) => f.level !== "ask")
    : result.flags;
  const errors = flags.filter((f) => f.level === "error").length;
  const audit: AuditEntry[] = entry?.shiftClose?.audit || [];
  const started = Boolean(mine || entry || storedDraft(draftId));
  const cashColour =
    result.cashLevel === "ok"
      ? "text-green-700 dark:text-green-400"
      : result.cashLevel === "warn"
        ? "text-amber-700 dark:text-amber-300"
        : "text-red-700 dark:text-red-400";

  return (
    <div className="space-y-3" data-section="shift-closer">
      <section className="card space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold">Close Shift</h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Photograph the notebook page. The app reads it, does the sums and
              writes the Combined Format.
            </p>
          </div>
          {locked ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-3 py-1 text-sm font-semibold text-green-800">
              <Lock size={14} /> Closed
            </span>
          ) : entry ? (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">
              {entry.shiftClose?.reopened
                ? "Open for correction"
                : "Saved, not closed"}
            </span>
          ) : saved ? (
            <span className="rounded-full bg-gray-200 px-3 py-1 text-sm font-semibold text-gray-800">
              Totals only, from the monthly table
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-3">
          <label className="text-sm font-medium">
            Date
            <input
              type="date"
              value={date}
              onChange={(e) =>
                e.target.value && setPicked(`${e.target.value}_${shift}`)
              }
              className="mt-1 block rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-600 dark:bg-gray-900"
            />
          </label>
          <fieldset className="text-sm font-medium">
            <legend>Shift</legend>
            <div className="mt-1 flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-600">
              {(["Day", "Night"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={shift === s}
                  onClick={() => setPicked(`${date}_${s}`)}
                  className={`px-5 py-2.5 font-semibold ${
                    shift === s
                      ? "bg-amber-500 text-gray-950"
                      : "bg-white dark:bg-gray-900"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        {urls.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {urls.map((u, i) => (
              <div key={u} className="relative shrink-0">
                <button type="button" onClick={() => setZoom(u)}>
                  <img
                    src={u}
                    alt={`Notebook page ${i + 1}`}
                    className="h-40 w-auto rounded-lg border border-gray-300 object-contain dark:border-gray-600"
                  />
                </button>
                {files.length > 0 && !busy && (
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    onClick={() =>
                      setPhotos({
                        key,
                        files: files.filter((_, j) => j !== i),
                      })
                    }
                    className="absolute right-1 top-1 rounded-full bg-gray-900/80 p-1.5 text-white"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {!locked && (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => camera.current?.click()}
                disabled={busy}
              >
                <Camera size={18} /> Take photo
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => gallery.current?.click()}
                disabled={busy}
              >
                <ImageIcon size={18} /> Choose photos
              </button>
              <input
                ref={camera}
                type="file"
                data-intake="shift"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={gallery}
                type="file"
                data-intake="shift"
                accept="image/*"
                multiple
                className="hidden"
                data-testid="shift-photos"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            <label className="block text-sm font-medium">
              Dipsticks, corrections or anything not on the page
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                disabled={busy}
                placeholder={
                  "Petrol 8,100 / Diesel 7,150\nTill: 50,000\n4 petrol Top: 61,262,410.25"
                }
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white p-3 text-base font-normal dark:border-gray-600 dark:bg-gray-900"
              />
            </label>
            <button
              type="button"
              className="btn btn-primary w-full justify-center py-3 text-base sm:w-auto"
              disabled={busy || (!unread.length && !message.trim())}
              onClick={() => void generate()}
            >
              {busy ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <Sparkles size={18} />
              )}
              {busy
                ? "Reading the page…"
                : unread.length
                  ? "Read photo and calculate"
                  : "Apply and calculate"}
            </button>
            {files.length > 0 && unread.length === 0 && !busy && (
              <button
                type="button"
                className="ml-3 text-sm font-semibold text-blue-700 dark:text-blue-300"
                onClick={() => {
                  if (
                    !confirm(
                      "Read the photo again from the start? Figures you corrected here are replaced.",
                    )
                  )
                    return;
                  change(emptyDraft(date, shift, draft.nozzles), []);
                  setDone([]);
                }}
              >
                Start again from the photo
              </button>
            )}
          </>
        )}
        {error && (
          <p
            role="alert"
            className={`rounded-lg border p-3 text-sm ${FLAG_STYLE.error}`}
          >
            {error}
          </p>
        )}
        {said.length > 0 && (
          <p role="status" className="text-sm text-gray-700 dark:text-gray-200">
            From your message: {said.join("; ")}.
          </p>
        )}
      </section>

      {draft.nozzles.length === 0 && (
        <section className="card space-y-3">
          <h3 className="text-lg font-bold">Set up your nozzles once</h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Paste the last Combined Format or Nozzle Reading Format from
            WhatsApp. Its Tops become the next shift's Bottoms, and every nozzle
            is remembered from then on.
          </p>
          <textarea
            value={setup}
            onChange={(e) => setSetup(e.target.value)}
            rows={6}
            aria-label="Last Combined Format"
            className="w-full rounded-lg border border-gray-300 bg-white p-3 text-sm dark:border-gray-600 dark:bg-gray-900"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!setup.trim()}
              onClick={startFrom}
            >
              Use these nozzles
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={addBlankNozzle}
            >
              <Plus size={16} /> Add one by hand
            </button>
          </div>
        </section>
      )}

      {draft.nozzles.length > 0 && (
        <div ref={resultRef} className="scroll-mt-16 space-y-3">
          {started && flags.length > 0 && (
            <section className="card space-y-2" aria-label="Checks">
              <h3 className="text-lg font-bold">
                {errors
                  ? `Fix ${errors} thing${errors === 1 ? "" : "s"} before closing`
                  : "Check these"}
              </h3>
              <ul className="space-y-2">
                {[...flags]
                  .sort(
                    (a, b) =>
                      ["error", "ask", "warn", "info"].indexOf(a.level) -
                      ["error", "ask", "warn", "info"].indexOf(b.level),
                  )
                  .map((f, i) => {
                    const Icon = FLAG_ICON[f.level];
                    return (
                      <li
                        key={i}
                        className={`flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm ${FLAG_STYLE[f.level]}`}
                      >
                        <Icon size={16} className="shrink-0" />
                        <span className="min-w-0 flex-1 basis-56">
                          {f.text}
                        </span>
                        {!locked && f.fix && (
                          <button
                            type="button"
                            className="rounded-lg border border-current px-3 py-1.5 font-semibold"
                            onClick={() =>
                              changeNozzle(f.nozzleId!, {
                                [f.fix!.field]: f.fix!.value,
                              })
                            }
                          >
                            {f.fix.label}
                          </button>
                        )}
                        {f.level === "ask" && (
                          <span className="flex gap-2">
                            {([true, false] as const).map((yes) => (
                              <button
                                key={String(yes)}
                                type="button"
                                className="rounded-lg border border-current px-3 py-1.5 font-semibold"
                                onClick={() =>
                                  changeNozzle(f.nozzleId!, {
                                    countMovement: yes,
                                  })
                                }
                              >
                                {yes ? "Yes, count it" : "No"}
                              </button>
                            ))}
                          </span>
                        )}
                      </li>
                    );
                  })}
              </ul>
              {!locked &&
                draft.unplaced.map((b, i) => (
                  <label
                    key={i}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    {fmt(b.topKsh ?? 0)} - {fmt(b.topL ?? 0)} is nozzle
                    <select
                      value=""
                      onChange={(e) => {
                        const rest = draft.unplaced.filter((_, j) => j !== i);
                        const fresh = /^new:(.+)$/.exec(e.target.value);
                        if (fresh) {
                          const no =
                            draft.nozzles.reduce(
                              (m, n) => Math.max(m, n.no),
                              0,
                            ) + 1;
                          const id = `N${no}-${Date.now().toString(36)}`;
                          const more = addNozzle(draft, {
                            id,
                            no,
                            fuel: fresh[1],
                            name: `No.${no}`,
                            lastKsh: null,
                            lastL: null,
                            lastKey: null,
                          });
                          change({
                            ...more,
                            unplaced: rest,
                            nozzles: more.nozzles.map((n) =>
                              n.id === id ? setBlock(n, b) : n,
                            ),
                          });
                          return;
                        }
                        change({
                          ...draft,
                          unplaced: rest,
                          nozzles: draft.nozzles.map((n) =>
                            n.id === e.target.value ? setBlock(n, b) : n,
                          ),
                        });
                      }}
                      className="rounded-lg border border-gray-300 bg-white p-2 dark:border-gray-600 dark:bg-gray-900"
                    >
                      <option value="">Choose</option>
                      {draft.nozzles.map((n) => (
                        <option key={n.id} value={n.id}>
                          No.{n.no} {title(n.fuel)}
                        </option>
                      ))}
                      {fuels.map((f) => (
                        <option key={f} value={`new:${f}`}>
                          A new {title(f)} nozzle
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-outline text-xs"
                      onClick={() =>
                        change({
                          ...draft,
                          unplaced: draft.unplaced.filter((_, j) => j !== i),
                        })
                      }
                    >
                      Not a nozzle, remove
                    </button>
                  </label>
                ))}
            </section>
          )}

          <fieldset disabled={locked || busy} className="min-w-0 space-y-3">
            <section className="card space-y-3">
              <h3 className="text-lg font-bold">
                Nozzles ({draft.nozzles.length})
              </h3>
              <div className="grid gap-3 lg:grid-cols-2">
                {draft.nozzles.map((n) => {
                  const r = result.nozzles.find((x) => x.id === n.id)!;
                  return (
                    <article
                      key={n.id}
                      className="rounded-lg border border-gray-200 p-3 dark:border-gray-700"
                      aria-label={`Nozzle ${n.no}`}
                    >
                      <header className="mb-2 flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-1 font-bold">
                          No.
                          <input
                            type="number"
                            min={1}
                            max={99}
                            aria-label={`Number of nozzle ${n.no}`}
                            value={n.no || ""}
                            onChange={(e) => {
                              const no = Number(e.target.value) || 0;
                              changeNozzle(n.id, {
                                no,
                                name: /^(no\.?\s*)?\d*$/i.test(n.name || "")
                                  ? `No.${no}`
                                  : n.name,
                              });
                            }}
                            className="w-14 rounded border border-gray-300 bg-white px-2 py-1 text-sm disabled:border-transparent disabled:bg-transparent dark:border-gray-600 dark:bg-gray-900"
                          />
                        </label>
                        <select
                          aria-label={`Nozzle ${n.no} fuel`}
                          value={n.fuel}
                          onChange={(e) =>
                            changeNozzle(n.id, { fuel: e.target.value })
                          }
                          className="rounded border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-900"
                        >
                          {[...new Set([...fuels, n.fuel])].map((f) => (
                            <option key={f} value={f}>
                              {f === "petrol" || f === "diesel"
                                ? title(f)
                                : getFuelLabel(f as any)}
                            </option>
                          ))}
                        </select>
                        <span
                          className={`text-xs ${r.status === "error" || r.status === "no_reading" ? "font-semibold text-red-700 dark:text-red-400" : "text-gray-600 dark:text-gray-300"}`}
                        >
                          {STATUS[r.status]}
                        </span>
                        {!locked && (
                          <button
                            type="button"
                            aria-label={`Remove nozzle ${n.no}`}
                            className="ml-auto p-1 text-gray-500 hover:text-red-600"
                            onClick={() => {
                              if (
                                confirm(
                                  `Remove nozzle ${n.no} from the station's list?`,
                                )
                              )
                                change({
                                  ...draft,
                                  nozzles: draft.nozzles.filter(
                                    (x) => x.id !== n.id,
                                  ),
                                });
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </header>
                      <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-center gap-1.5 text-sm sm:grid-cols-[4rem_minmax(0,1.15fr)_minmax(0,1fr)]">
                        <span className="hidden sm:block" />
                        <span className="text-right text-xs">Ksh</span>
                        <span className="text-right text-xs">Litres</span>
                        {(
                          [
                            ["Top", "topKsh", "topL", n.lastKsh, n.lastL],
                            [
                              "Bottom",
                              "bottomKsh",
                              "bottomL",
                              n.lastKsh,
                              n.lastL,
                            ],
                          ] as const
                        ).map(([label, a, b, hintA, hintB]) => (
                          <div key={label} className="contents">
                            <span className="col-span-2 sm:col-span-1">
                              {label}
                            </span>
                            <Figure
                              label={`Nozzle ${n.no} ${label} Ksh`}
                              value={n[a]}
                              mark={n.uncertain.includes(a)}
                              placeholder={hintA === null ? "" : fmt(hintA)}
                              onChange={(v) => changeNozzle(n.id, { [a]: v })}
                            />
                            <Figure
                              label={`Nozzle ${n.no} ${label} litres`}
                              value={n[b]}
                              mark={n.uncertain.includes(b)}
                              placeholder={hintB === null ? "" : fmt(hintB)}
                              onChange={(v) => changeNozzle(n.id, { [b]: v })}
                            />
                          </div>
                        ))}
                        <strong className="col-span-2 sm:col-span-1">
                          Sold
                        </strong>
                        <strong className="text-right tabular-nums">
                          {fmt(r.ksh)}
                        </strong>
                        <strong className="text-right tabular-nums">
                          {fmt(r.litres)}
                        </strong>
                      </div>
                      <details className="mt-2 text-sm">
                        <summary className="cursor-pointer text-gray-600 dark:text-gray-300">
                          Written sales and pump test
                        </summary>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {(
                            [
                              ["Written Ksh", "writtenKsh"],
                              ["Written L", "writtenL"],
                              ["Test, returned L", "testL"],
                            ] as const
                          ).map(([label, f]) => (
                            <label key={f} className="text-xs">
                              {label}
                              <Figure
                                label={`Nozzle ${n.no} ${label}`}
                                value={f === "testL" ? n[f] || null : n[f]}
                                mark={n.uncertain.includes(f)}
                                onChange={(v) =>
                                  changeNozzle(n.id, {
                                    [f]: f === "testL" ? (v ?? 0) : v,
                                  })
                                }
                              />
                            </label>
                          ))}
                        </div>
                      </details>
                    </article>
                  );
                })}
              </div>
              {!locked && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={addBlankNozzle}
                >
                  <Plus size={16} /> Add nozzle
                </button>
              )}
            </section>

            <div className="grid gap-3 lg:grid-cols-2">
              <section className="card space-y-3">
                <h3 className="text-lg font-bold">Money</h3>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <label>
                    Total sales on the page
                    <Figure
                      label="Total sales on the page"
                      value={draft.totalSales}
                      onChange={(v) => change({ ...draft, totalSales: v })}
                    />
                  </label>
                  <div>
                    From the readings
                    <p className="py-2 text-right font-bold tabular-nums">
                      {fmt(result.ksh)}
                    </p>
                  </div>
                </div>
                <div className="space-y-2 text-sm">
                  <span>Till</span>
                  {(draft.tills.length ? draft.tills : [null]).map((t, i) => (
                    <Figure
                      key={i}
                      label={`Till amount ${i + 1}`}
                      value={t}
                      onChange={(v) => {
                        const tills = [...draft.tills];
                        if (v === null) tills.splice(i, 1);
                        else tills[i] = v;
                        change({ ...draft, tills });
                      }}
                    />
                  ))}
                  {draft.tills.length > 0 && !locked && (
                    <button
                      type="button"
                      className="text-sm font-semibold text-blue-700 dark:text-blue-300"
                      onClick={() =>
                        change({ ...draft, tills: [...draft.tills, 0] })
                      }
                    >
                      + Add till amount
                    </button>
                  )}
                </div>
                <div className="space-y-2 text-sm">
                  <span>Expenses</span>
                  {draft.expenses.map((e, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-[1fr_7.5rem_auto] items-center gap-2"
                    >
                      <div className="min-w-0">
                        <input
                          type="text"
                          aria-label={`Expense ${i + 1} name`}
                          value={e.name}
                          onChange={(ev) =>
                            change({
                              ...draft,
                              expenses: draft.expenses.map((x, j) =>
                                j === i ? { ...x, name: ev.target.value } : x,
                              ),
                            })
                          }
                          className={`${field} !text-left`}
                        />
                        {e.quantity && e.unitPrice ? (
                          <span className="text-xs text-gray-600 dark:text-gray-300">
                            {e.quantity} x {fmt(e.unitPrice)}
                          </span>
                        ) : null}
                        {isAdvance(e.name) && (
                          <AdvanceFor
                            words={e.name}
                            people={people}
                            locked={locked}
                            onPick={(name) =>
                              change({
                                ...draft,
                                expenses: draft.expenses.map((x, j) =>
                                  j === i
                                    ? { ...x, name: `Advance ${name}` }
                                    : x,
                                ),
                              })
                            }
                          />
                        )}
                      </div>
                      <Figure
                        label={`Expense ${i + 1} amount`}
                        value={e.amount}
                        mark={e.amount === null}
                        onChange={(v) =>
                          change({
                            ...draft,
                            expenses: draft.expenses.map((x, j) =>
                              j === i ? { ...x, amount: v } : x,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label={`Remove expense ${e.name}`}
                        className="p-2 text-gray-500 hover:text-red-600"
                        onClick={() =>
                          change({
                            ...draft,
                            expenses: draft.expenses.filter((_, j) => j !== i),
                          })
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                  {!locked && (
                    <button
                      type="button"
                      className="text-sm font-semibold text-blue-700 dark:text-blue-300"
                      onClick={() =>
                        change({
                          ...draft,
                          expenses: [
                            ...draft.expenses,
                            { name: "", amount: null },
                          ],
                        })
                      }
                    >
                      + Add expense
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <label>
                    Cash counted
                    <Figure
                      label="Cash counted"
                      value={draft.cash}
                      placeholder={fmt(result.expectedCash)}
                      onChange={(v) => change({ ...draft, cash: v })}
                    />
                  </label>
                  <div>
                    Cash expected
                    <p className="py-2 text-right font-bold tabular-nums">
                      {fmt(result.expectedCash)}
                    </p>
                  </div>
                </div>
                {result.cashWritten && (
                  <p className={`text-sm font-semibold ${cashColour}`}>
                    {result.cashDiff === 0
                      ? "Cash agrees exactly."
                      : `Cash is ${result.cashDiff < 0 ? "short" : "over"} by ${fmt(Math.abs(result.cashDiff))}.`}
                  </p>
                )}
                {!locked &&
                  result.cashLevel === "bad" &&
                  result.cashDiff < 0 && (
                    <button
                      type="button"
                      className="btn btn-outline text-sm"
                      onClick={() =>
                        change({
                          ...draft,
                          expenses: [
                            ...draft.expenses,
                            {
                              name: "Attendant short",
                              amount: Math.abs(result.cashDiff),
                            },
                          ],
                        })
                      }
                    >
                      Record {fmt(Math.abs(result.cashDiff))} as attendant short
                    </button>
                  )}
              </section>

              <section className="card space-y-3">
                <h3 className="text-lg font-bold">Dipsticks</h3>
                {Object.entries(draft.dips).map(([fuel, d]) => {
                  const r = result.dips.find((x) => x.fuel === fuel);
                  const setDip = (patch: Partial<typeof d>) =>
                    change({
                      ...draft,
                      dips: { ...draft.dips, [fuel]: { ...d, ...patch } },
                    });
                  return (
                    <div key={fuel} className="space-y-1 text-sm">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          {title(fuel)} before
                          {r?.previousKey ? (
                            <p className="py-2 text-right tabular-nums">
                              {r.previous!.toLocaleString("en-US")}
                            </p>
                          ) : (
                            <Figure
                              label={`${title(fuel)} dipstick before`}
                              value={d.opening}
                              onChange={(v) => setDip({ opening: v })}
                            />
                          )}
                        </div>
                        <label>
                          Delivered
                          <Figure
                            label={`${title(fuel)} delivered`}
                            value={d.delivered || null}
                            placeholder="0"
                            onChange={(v) => setDip({ delivered: v ?? 0 })}
                          />
                        </label>
                        <label>
                          Now
                          <Figure
                            label={`${title(fuel)} dipstick now`}
                            value={d.closing}
                            onChange={(v) => setDip({ closing: v })}
                          />
                        </label>
                      </div>
                      {r?.variance != null && (
                        <p className="text-gray-700 dark:text-gray-200">
                          Tank down {fmt(r.sold!)} L, pumps sold {fmt(r.pump)}{" "}
                          L, difference{" "}
                          <strong>
                            {r.variance > 0 ? "+" : ""}
                            {fmt(r.variance)} L
                          </strong>
                        </p>
                      )}
                    </div>
                  );
                })}
              </section>
            </div>
          </fieldset>

          <section className="card flex flex-wrap items-center gap-3">
            {locked ? (
              <>
                <p className="min-w-0 flex-1 text-sm">
                  <CheckCircle2
                    size={16}
                    className="mr-1 inline text-green-600"
                  />
                  Closed by {entry.shiftClose.finalisedBy} on{" "}
                  {new Date(entry.shiftClose.finalisedAt).toLocaleString()}.
                </p>
                {isOwner || isManager ? (
                  reason === null ? (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setReason("")}
                    >
                      Correct this shift
                    </button>
                  ) : (
                    <form
                      className="flex w-full flex-wrap gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        reopen();
                      }}
                    >
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        aria-label="Reason for the correction"
                        placeholder="Why does it need a correction?"
                        className={`${field} min-w-0 flex-1 !text-left`}
                      />
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={!reason.trim()}
                      >
                        Open for correction
                      </button>
                    </form>
                  )
                ) : (
                  <span className="text-sm text-gray-600 dark:text-gray-300">
                    Only an owner or manager can correct it.
                  </span>
                )}
              </>
            ) : (
              <>
                <p className="min-w-0 flex-1 text-sm">
                  {errors
                    ? "Fix the red items above first."
                    : "Closing saves the shift, adds it to the month and locks it."}
                </p>
                <button
                  type="button"
                  className="btn btn-primary px-6 py-3 text-base"
                  disabled={!started || !result.canFinalise || saving || busy}
                  onClick={() => void finalise()}
                >
                  {saving ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Lock size={18} />
                  )}
                  Close shift
                </button>
              </>
            )}
          </section>

          {locked &&
            shift === "Night" &&
            nextShift(key).slice(0, 7) !== key.slice(0, 7) && (
              <section className="card flex flex-wrap items-center gap-3">
                <p className="min-w-0 flex-1">
                  {monthName(key.slice(0, 7))} is finished
                  {month.missing.length
                    ? `, but ${month.missing.length} shift${month.missing.length === 1 ? " is" : "s are"} not saved.`
                    : ". Its report is ready to download and keep."}
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onOpenMonth}
                >
                  Open the monthly report
                </button>
              </section>
            )}

          {audit.length > 0 && (
            <details className="card text-sm">
              <summary className="cursor-pointer font-semibold">
                Corrections ({audit.length})
              </summary>
              <ul className="mt-2 space-y-2">
                {audit.map((a, i) => (
                  <li key={i}>
                    {new Date(a.at).toLocaleString()}, {a.by}: {a.reason}
                    <ul className="ml-5 list-disc text-gray-700 dark:text-gray-200">
                      {(a.changes.length
                        ? a.changes
                        : ["No figure changed"]
                      ).map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <ShiftFormats
            draft={draft}
            result={result}
            history={{
              ...history,
              // The month includes this shift as it stands on the screen.
              [key]: locked
                ? entry
                : shiftRecord(draft, result, {
                    existing: entry,
                    by,
                    at: entry?.savedAt || "",
                  }),
            }}
            final={locked}
          />
        </div>
      )}

      {zoom && (
        <div
          role="dialog"
          aria-label="Notebook page"
          className="fixed inset-0 z-50 overflow-auto bg-black/90 p-2"
          onClick={() => setZoom(null)}
        >
          <img
            src={zoom}
            alt="Notebook page"
            className="mx-auto w-full max-w-3xl"
          />
        </div>
      )}
    </div>
  );
}

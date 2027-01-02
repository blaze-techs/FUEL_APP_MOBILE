import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSearch, Loader2, X } from "lucide-react";
import { handToBatch } from "@/react-app/components/BatchEntry";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { allSpending } from "@/react-app/lib/spending";
import { emit } from "@/react-app/lib/automation-engine";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { COMPLIANCE_DOCS_KEY } from "@/react-app/lib/compliance-documents";
import { getVATRate } from "@/react-app/config/pricing";
import { getDetectedCountryCode } from "@/react-app/lib/currency";
import { AGREEMENTS_KEY } from "@/react-app/lib/agreements-service";
import { isPdf, isPicture } from "@/react-app/lib/file-text";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  clientOf,
  COMPANY_FIELD,
  KINDS,
  findSaved,
  missingIn,
  sameItem,
  productOf,
  renewedBy,
  summary,
  tidyItem,
  type IntakeField,
  type IntakeItem,
  type IntakeKind,
  type SavedData,
} from "@/react-app/lib/document-intake";
import { CLOUD_KEYS } from "@/react-app/lib/forecourt-features";
import {
  canRead,
  onIntakeRequest,
  readDocument,
  readsUploads,
  type Handled,
  type Intake,
  type IntakeRequest,
} from "@/react-app/lib/intake-read";
import {
  agreementOf,
  employeeOf,
  expenseOf,
  offloadOf,
  paymentOf,
  permitOf,
  readingOf,
  renewPermit,
  supplierOf,
  testOf,
  withCustomerFuel,
} from "@/react-app/lib/intake-save";
import {
  addBatchTransactions,
  getTransactions,
  navigateToTab,
} from "@/react-app/lib/mpesa-integration-service";
import {
  adjustStock,
  fetchAllProducts,
  receiveStock,
} from "@/react-app/lib/pos-service";
import { fmt } from "@/react-app/lib/shift-close";
import { longShift } from "@/react-app/lib/shift-formats";
import { planBatch } from "@/react-app/lib/shift-batch";
import { bookStock, fuelId } from "@/react-app/lib/tank-book";
import { getSupabaseClient, supabase } from "@/supabase/client";

interface Job {
  id: number;
  file: File;
  handled: Handled[];
  asked: boolean;
  wanted?: IntakeKind;
  state: "waiting" | "reading" | "found" | "empty" | "saved";
  read?: Intake;
  /** Entries the person does not want. */
  off: Set<string>;
  /** How far a long file is. */
  step?: string;
  saved?: Array<{ kind: IntakeKind | "shift"; count: number }>;
  failed?: string[];
}

const NOTHING: SavedData = {
  offloads: [],
  expenses: [],
  products: [],
  payments: [],
  clients: {},
  readings: [],
  suppliers: [],
  permits: [],
  employees: [],
  tests: [],
  agreements: [],
  company: {},
};
/** A folder of photos is stored at once, but not all sent to be read. */
const MOST_AT_ONCE = 10;

const list = async (key: string, stationId?: string): Promise<any[]> => {
  const v = await cloudStorageService.get<unknown>(key, stationId);
  return Array.isArray(v) ? v : [];
};

/** Change a saved list, starting from how it is saved now. */
async function change(
  key: string,
  stationId: string | undefined,
  make: (now: any[]) => any[],
) {
  const now =
    cloudStorageService.pendingOfflineOps() > 0
      ? cloudStorageService.getCached<any[]>(key, stationId)
      : // Not caught: writing on top of a list that could not be read would
        // erase it.
        await cloudStorageService.get<any[]>(key, stationId);
  await cloudStorageService.setAndShow(
    key,
    make(Array.isArray(now) ? now : []),
    stationId,
  );
}

async function keepPermitFile(file: File) {
  const client = getSupabaseClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return undefined;
  const name = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `documents/${user.id}/${Date.now()}-comp-${name}`;
  const { error } = await client.storage
    .from("fuelpro-files")
    .upload(path, file, {
      contentType: file.type || "application/octet-stream",
      cacheControl: "3600",
    });
  if (error) return undefined;
  const { data } = client.storage.from("fuelpro-files").getPublicUrl(path);
  return {
    path,
    url: data.publicUrl,
    name: file.name,
    type: file.type,
    size: file.size,
  };
}

const show = (f: IntakeField, v: string) =>
  f.type === "number" && v && Number.isFinite(Number(v))
    ? Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })
    : f.type === "choice"
      ? (f.options?.find(([o]) => o === v)?.[1] ?? v)
      : v;

const INPUT =
  "mt-1 w-full rounded-lg border bg-white px-2 py-2 text-sm text-gray-900 dark:bg-gray-900 dark:text-white";

function Entry({
  item,
  on,
  saved,
  note,
  fuels,
  onToggle,
  onEdit,
}: {
  item: IntakeItem;
  on: boolean;
  saved: boolean;
  note?: string;
  fuels: string[];
  onToggle: () => void;
  onEdit: (key: string, value: string) => void;
}) {
  const info = KINDS[item.kind];
  const missing = missingIn(item);
  const [open, setOpen] = useState(
    !saved && (missing.length > 0 || item.check.length > 0),
  );
  const line = info.fields
    .filter((f) => item.fields[f.key] && f.type !== "time")
    .slice(0, 5)
    .map((f) => show(f, item.fields[f.key]))
    .join(", ");
  return (
    <li className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={on}
          onChange={onToggle}
          aria-label={`Save ${line}`}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="break-words text-sm">{line || "Empty entry"}</span>
          <span className="block text-xs text-gray-600 dark:text-gray-300">
            {saved
              ? "Already saved"
              : missing.length
                ? `Fill in: ${missing.join(", ")}`
                : open
                  ? "Close"
                  : "Tap to check or change"}
          </span>
        </button>
      </div>
      {(item.note || note) && (
        <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
          {[item.note, note].filter(Boolean).join(" ")}
        </p>
      )}
      {open && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {info.fields.map((f) => {
            const v = item.fields[f.key] || "";
            const doubt = item.check.includes(f.key);
            const bad = doubt || (f.required && missing.includes(f.label));
            const border = bad
              ? "border-amber-500"
              : "border-gray-300 dark:border-gray-600";
            return (
              <label key={f.key} className="text-xs">
                {f.label}
                {f.required ? " *" : ""}
                {doubt && (
                  <span className="text-amber-700 dark:text-amber-300">
                    {" "}
                    check this
                  </span>
                )}
                {f.type === "fuel" || f.type === "choice" ? (
                  <select
                    value={v}
                    onChange={(e) => onEdit(f.key, e.target.value)}
                    className={`${INPUT} ${border}`}
                  >
                    {(f.type === "fuel" || !v) && (
                      <option value="">Choose</option>
                    )}
                    {(f.type === "fuel"
                      ? fuels.map((x) => [x, x] as [string, string])
                      : f.options!
                    ).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={
                      f.type === "date" || f.type === "time" ? f.type : "text"
                    }
                    inputMode={f.type === "number" ? "decimal" : undefined}
                    value={v}
                    onChange={(e) =>
                      onEdit(
                        f.key,
                        f.type === "number"
                          ? e.target.value.replace(/,/g, "")
                          : e.target.value,
                      )
                    }
                    className={`${INPUT} ${border}`}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
    </li>
  );
}

/**
 * Reads every file chosen anywhere in the app and offers what it holds for
 * other tabs. A screen opts out with data-intake="off" (logos, backups) and
 * says what it reads itself with data-intake="quality" and the like.
 */
export default function DocumentIntake({
  canOpen,
}: {
  canOpen: (tab: string) => boolean;
}) {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const { user } = useAuth();
  const stationId = currentStation?.id;
  const fuelTypes = useStationFuelTypes(stationId);
  const fuels = fuelTypes.activeFuelTypes.map((f) => f.name);
  const fuelOf = (raw: string) => fuelTypes.findFuelType(raw)?.name ?? "";

  const [jobs, setJobs] = useState<Job[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [data, setData] = useState<SavedData>(NOTHING);
  const [saving, setSaving] = useState(false);
  const nextId = useRef(1);
  const latest = useRef(state);
  latest.current = state;
  const patch = (id: number, p: Partial<Job>) =>
    setJobs((all) => all.map((j) => (j.id === id ? { ...j, ...p } : j)));

  const add = (r: IntakeRequest) => {
    const files = r.files
      .filter(canRead)
      // Close Shift reads its photos itself, with more care.
      .filter((f) => !(r.handled?.includes("shift") && isPicture(f)))
      .slice(0, MOST_AT_ONCE);
    setJobs((all) => [
      ...all.filter((j) => j.state !== "saved" && j.state !== "empty"),
      ...files.map((file) => ({
        id: nextId.current++,
        file,
        handled: r.handled ?? [],
        asked: !!r.asked,
        wanted: r.wanted,
        state: "waiting" as const,
        off: new Set<string>(),
      })),
    ]);
  };
  const addRef = useRef(add);
  addRef.current = add;

  useEffect(() => {
    const off = onIntakeRequest((r) => addRef.current(r));
    const setting = (el: EventTarget | null) =>
      (el as Element | null)
        ?.closest?.("[data-intake]")
        ?.getAttribute("data-intake") ?? "";
    const take = (files: ArrayLike<File> | null | undefined, how: string) => {
      if (!files?.length || how === "off" || !readsUploads()) return;
      addRef.current({
        files: Array.from(files),
        handled: how ? (how.split(",") as Handled[]) : [],
      });
    };
    // Before the screen's own handler, which empties the field afterwards.
    const onChange = (e: Event) => {
      const el = e.target as HTMLInputElement | null;
      if (el?.tagName === "INPUT" && el.type === "file")
        take(el.files, setting(el));
    };
    // Only drops that a screen accepted, which is known once it has run. The
    // files must be taken now: afterwards the event has none.
    const onDrop = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files || [])];
      const how = setting(e.target);
      setTimeout(() => e.defaultPrevented && take(files, how));
    };
    document.addEventListener("change", onChange, true);
    window.addEventListener("drop", onDrop, true);
    return () => {
      off();
      document.removeEventListener("change", onChange, true);
      window.removeEventListener("drop", onDrop, true);
    };
  }, []);

  // Another station: what was read belongs to the one before.
  const station = useRef(stationId);
  useEffect(() => {
    if (station.current === stationId) return;
    station.current = stationId;
    setJobs([]);
    setOpenId(null);
    setData(NOTHING);
  }, [stationId]);

  const loadSaved = async (): Promise<SavedData> => {
    const quiet = <T,>(p: Promise<T>, other: T) => p.catch(() => other);
    const [
      expenses,
      products,
      payments,
      readings,
      suppliers,
      permits,
      employees,
      tests,
      agreements,
    ] = await Promise.all([
      quiet(list("expenses_data", stationId), []),
      stationId ? quiet(fetchAllProducts(stationId), []) : [],
      quiet(getTransactions(stationId) as Promise<any[]>, []),
      quiet(list(CLOUD_KEYS.tankReadings, stationId), []),
      quiet(list("suppliers_data", stationId), []),
      quiet(list(COMPLIANCE_DOCS_KEY, stationId), []),
      quiet(list("payroll_employees", stationId), []),
      quiet(list("fuel_quality_tests", stationId), []),
      quiet(list(AGREEMENTS_KEY, stationId), []),
    ]);
    return {
      offloads: latest.current.offloadingRecords,
      clients: latest.current.clients,
      // What a shift paid is written down already.
      expenses: [
        ...expenses,
        ...allSpending({
          expenses: [],
          history: latest.current.salesHistory,
        }),
      ],
      products,
      payments,
      readings,
      suppliers,
      permits,
      employees,
      tests,
      agreements,
      company: latest.current.companyData as unknown as Record<string, unknown>,
    };
  };

  // Three files at a time: one by one, ten photos took minutes.
  const busy = jobs.filter((j) => j.state === "reading").length >= 3;
  const next = busy ? undefined : jobs.find((j) => j.state === "waiting");
  useEffect(() => {
    if (!next) return;
    patch(next.id, { state: "reading" });
    void (async () => {
      const today = todayLocalISO();
      // Fetched while the file is being read, not after it.
      const savedNow = loadSaved();
      let read: Intake;
      try {
        // A screen that reads the file itself goes first.
        if (next.handled.length) await new Promise((r) => setTimeout(r, 600));
        read = await readDocument(next.file, {
          today,
          handled: next.handled,
          onStep: (step) => patch(next.id, { step }),
        });
      } catch (e) {
        patch(next.id, {
          state: "empty",
          failed: [(e as Error).message || "The file could not be read."],
        });
        return;
      }
      const saved = await savedNow;
      if (station.current !== stationId) return;
      setData(saved);
      const items = read.items
        .filter((i) => canOpen(KINDS[i.kind].tab))
        // A supplier the station knows is no news.
        .filter((i) => i.kind !== "supplier" || !findSaved(i, saved))
        .map((i) => {
          const raw = i.fields.fuel;
          if (!raw) return i;
          const name = fuelOf(raw);
          return name
            ? { ...i, fields: { ...i.fields, fuel: name } }
            : {
                ...i,
                fields: { ...i.fields, fuel: "" },
                check: [...i.check, "fuel"],
                note: [
                  i.note,
                  `The paper says "${raw}", which is not in your fuel list.`,
                ]
                  .filter(Boolean)
                  .join(" "),
              };
        });
      // The same line from two photos, or twice in one table.
      const twice = new Set(
        items
          .filter((i, n) => items.slice(0, n).some((x) => sameItem(x, i)))
          .map((i) => i.id),
      );
      for (const i of items)
        if (twice.has(i.id))
          i.note = [i.note, "This stands twice on the paper."]
            .filter(Boolean)
            .join(" ");
      const shifts = canOpen("sales") ? read.shifts : null;
      const notebook = canOpen("sales") && read.notebook;
      const found = items.length > 0 || !!shifts || notebook;
      patch(next.id, {
        state: found ? "found" : "empty",
        read: { ...read, items, shifts, notebook },
        off: new Set(
          items
            .filter((i) => twice.has(i.id) || findSaved(i, saved))
            .map((i) => i.id),
        ),
      });
      if (found && next.asked) setOpenId(next.id);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next?.id]);

  const job = jobs.find((j) => j.id === openId);
  const by = user?.name || user?.email || "Unknown";
  const plan = useMemo(
    () =>
      job?.read?.shifts
        ? planBatch(job.read.shifts, {
            history: state.salesHistory,
            by,
            at: new Date().toISOString(),
          })
        : null,
    [job?.read?.shifts, state.salesHistory, by],
  );

  useEffect(() => {
    if (!job) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpenId(null);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [job]);

  const edit = (item: IntakeItem, key: string, value: string) => {
    if (!job?.read) return;
    patch(job.id, {
      read: {
        ...job.read,
        items: job.read.items.map((i) => {
          if (i.id !== item.id) return i;
          const fields = { ...i.fields, [key]: value };
          // The total follows a corrected quantity or price.
          if (i.kind === "delivery" && (key === "quantity" || key === "rate")) {
            const total = Number(fields.quantity) * Number(fields.rate);
            if (total > 0) fields.total = String(Math.round(total * 100) / 100);
          }
          return {
            ...i,
            fields,
            check: i.check.filter((c) => c !== key),
            note: undefined,
          };
        }),
      },
    });
  };
  const toggle = (id: string) => {
    if (!job) return;
    const off = new Set(job.off);
    if (off.has(id)) off.delete(id);
    else off.add(id);
    patch(job.id, { off });
  };

  const chosen = job?.read?.items.filter((i) => !job.off.has(i.id)) ?? [];
  const newShifts =
    plan?.items.filter((i) => i.status === "new" && !job?.off.has(i.key)) ?? [];
  const unfinished = chosen.filter((i) => missingIn(i).length);

  const saveProduct = async (i: IntakeItem, source: string) => {
    if (!stationId) throw new Error("No station is open.");
    const f = i.fields;
    const amount = Number(f.quantity) || 0;
    // As it is now: the same item can stand on two lines.
    const now = productOf(await fetchAllProducts(stationId), i);
    const fail = (r: { success: boolean; error?: string }) => {
      if (!r.success) throw new Error(r.error);
    };
    if (!now) {
      const row = {
        sku: f.sku || `SKU-${Date.now().toString(36).toUpperCase()}`,
        name: f.name,
        category: f.category || "Other",
        unit: "pcs",
        cost_price: Number(f.cost) || 0,
        selling_price: Number(f.price) || 0,
        reorder_level: 10,
        stock_quantity: amount,
        tax_rate: getVATRate(getDetectedCountryCode()),
        is_active: true,
        is_taxable: true,
      };
      const { data: auth } = await supabase.auth.getUser();
      const { data: made, error } = await supabase
        .from("products")
        .insert({ ...row, station_id: stationId, owner_id: auth.user?.id })
        .select()
        .single();
      if (error) throw new Error(error.message);
      emit({
        type: "product:created",
        productId: made.id,
        stationId,
        data: row,
      });
      return;
    }
    if (amount > 0 && f.mode === "count")
      fail(
        await adjustStock(stationId, [
          {
            productId: now.id,
            previousQuantity: Number(now.stock_quantity) || 0,
            newQuantity: amount,
            reason: `Counted, from ${source}`,
          },
        ]),
      );
    else if (amount > 0)
      fail(
        await receiveStock(
          stationId,
          now.id,
          amount,
          `Received, from ${source}`,
          Number(f.cost) || undefined,
        ),
      );
    const prices: Record<string, number> = {};
    if (Number(f.cost) > 0) prices.cost_price = Number(f.cost);
    if (Number(f.price) > 0) prices.selling_price = Number(f.price);
    if (Object.keys(prices).length) {
      const { error } = await supabase
        .from("products")
        .update(prices)
        .eq("id", now.id);
      if (error) throw new Error(error.message);
    }
    emit({
      type: "stock:adjusted",
      productId: now.id,
      stationId,
      newQty: null,
      reason: `From ${source}`,
    });
  };

  const save = async () => {
    if (!job?.read) return;
    setSaving(true);
    const source = job.file.name;
    const today = todayLocalISO();
    const done: NonNullable<Job["saved"]> = [];
    const failed: string[] = [];
    // Written down by somebody else, or from another photo, since this was
    // read. What was already known then was ticked on purpose.
    const fresh = await loadSaved();
    const late = chosen.filter(
      (i) => !findSaved(i, data) && findSaved(i, fresh),
    );
    if (late.length) {
      setData(fresh);
      failed.push(
        late.length === 1
          ? "1 entry was written down already in the meantime, so it is left out."
          : `${late.length} entries were written down already in the meantime, so they are left out.`,
      );
    }
    const ready = chosen
      .filter((i) => !missingIn(i).length && !late.includes(i))
      .map((i) => tidyItem(i, today));
    const of = (k: IntakeKind) => ready.filter((i) => i.kind === k);
    const keptIds = new Set<string>();
    const put = async (
      kind: IntakeKind,
      write: (x: IntakeItem[]) => unknown,
    ) => {
      const items = of(kind);
      if (!items.length) return;
      try {
        await write(items);
        items.forEach((i) => keptIds.add(i.id));
        done.push({ kind, count: items.length });
      } catch (e) {
        failed.push(
          `${KINDS[kind].place}: ${(e as Error).message || "could not be saved"}`,
        );
      }
    };
    await put("delivery", (x) =>
      dispatch({
        type: "SET_OFFLOADING_RECORDS",
        payload: [
          ...latest.current.offloadingRecords,
          ...x.map((i) => offloadOf(i, source)),
        ],
      }),
    );
    await put("customerFuel", async (x) => {
      const now = latest.current;
      // The sheet that is open is newer than its saved copy.
      const saved = clientOf(now.clients, now.deliveredTo)?.[0];
      const name = saved || now.deliveredTo?.trim();
      const clients =
        name && now.deliveryData?.rows?.length
          ? {
              ...now.clients,
              [name]: {
                ...now.clients[name],
                ...now.deliveryData,
                deliveredTo: now.deliveredTo,
              },
            }
          : now.clients;
      const next = x.reduce(withCustomerFuel, clients);
      dispatch({ type: "SET_CLIENTS", payload: next });
      if (name && Array.isArray(next[name]?.rows))
        dispatch({
          type: "SET_DELIVERY_DATA",
          payload: {
            columns: next[name].columns,
            rows: next[name].rows,
            totals: next[name].totals,
          },
        });
    });
    await put("expense", (x) =>
      change("expenses_data", stationId, (now) => [
        ...x.map((i) => expenseOf(i, stationId || "default")),
        ...now,
      ]),
    );
    await put("payment", async (x) => {
      await addBatchTransactions(
        x.map((i) =>
          paymentOf(
            i,
            currentStation?.currency || state.companyData?.currency || "KES",
          ),
        ),
        stationId,
      );
      await cloudStorageService.setAndShow(
        "mpesa_transactions",
        await getTransactions(stationId),
        stationId,
      );
    });
    await put("tank", (x) => {
      const book = bookStock(
        latest.current.salesHistory,
        latest.current.offloadingRecords,
        data.readings,
      );
      return change(CLOUD_KEYS.tankReadings, stationId, (now) => [
        ...x.map((i) =>
          readingOf(i, book[fuelId(i.fields.fuel)]?.litres, today, source),
        ),
        ...now,
      ]);
    });
    await put("supplier", (x) =>
      change("suppliers_data", stationId, (now) => [
        ...x.map((i) => supplierOf(i, source)),
        ...now,
      ]),
    );
    await put("permit", async (x) => {
      // Of a thick file only its own page, not a copy of it all for each.
      const own = x.map((i) => Number(i.extra?.page) || 0).filter(Boolean);
      const papers =
        own.length && isPdf(job.file) && job.file.size > 3_000_000
          ? await import("@/react-app/lib/bundle-pdf")
              .then((m) => m.pagePictures(job.file, own))
              .catch(() => new Map<number, File>())
          : new Map<number, File>();
      const fresh = await Promise.all(
        x.map(async (i) => {
          const paper = papers.get(Number(i.extra?.page)) ?? job.file;
          const file = await keepPermitFile(paper).catch(() => undefined);
          return { i, permit: permitOf(i, source, file) };
        }),
      );
      await change(COMPLIANCE_DOCS_KEY, stationId, (now) =>
        fresh.reduce((all, { i, permit }) => {
          const old = renewedBy(i, all);
          return old
            ? all.map((p) => (p === old ? renewPermit(p, permit) : p))
            : [permit, ...all];
        }, now),
      );
    });
    await put("agreement", (x) =>
      change(AGREEMENTS_KEY, stationId, (now) => [
        ...x.map((i) => agreementOf(i, source)),
        ...now,
      ]),
    );
    await put("business", (x) => {
      const now = latest.current.companyData;
      const filled = Object.fromEntries(
        Object.entries(COMPANY_FIELD)
          .map(([from, to]) => [to, x[0].fields[from]?.trim()])
          .filter(([, v]) => v),
      );
      dispatch({
        type: "SET_COMPANY_DATA",
        payload: { ...now, ...filled },
      });
    });
    await put("employee", (x) =>
      change("payroll_employees", stationId, (now) => [
        ...x.map((i, n) => employeeOf(i, n, source)),
        ...now,
      ]),
    );
    await put("quality", (x) =>
      change("fuel_quality_tests", stationId, (now) => [
        ...x.map((i) => {
          const t = fuelTypes.findFuelType(i.fields.fuel);
          return testOf(i, t?.code || t?.name || "", source);
        }),
        ...now,
      ]),
    );
    // One by one: each takes the stock as the one before left it.
    const products = of("product");
    let stocked = 0;
    for (const i of products)
      try {
        await saveProduct(i, source);
        keptIds.add(i.id);
        stocked += 1;
      } catch (e) {
        failed.push(`${i.fields.name}: ${(e as Error).message}`);
      }
    if (stocked) done.push({ kind: "product", count: stocked });
    if (newShifts.length) {
      dispatch({
        type: "SET_SALES_HISTORY",
        payload: {
          ...latest.current.salesHistory,
          ...Object.fromEntries(newShifts.map((s) => [s.key, s.record])),
        },
      });
      const { salesDate, shift } = latest.current;
      if (newShifts.some((s) => s.key === `${salesDate}_${shift}`))
        dispatch({ type: "SET_SALES_DATE", payload: salesDate });
      done.push({ kind: "shift", count: newShifts.length });
    }
    setSaving(false);
    const left = job.read.items.filter(
      (i) => !keptIds.has(i.id) && !job.off.has(i.id),
    );
    if (failed.length || left.length)
      patch(job.id, {
        failed,
        saved: [...(job.saved ?? []), ...done],
        read: { ...job.read, items: left, shifts: null },
      });
    else {
      patch(job.id, {
        state: "saved",
        saved: [...(job.saved ?? []), ...done],
        failed: [],
      });
      setOpenId(null);
    }
  };

  const openShifts = () => {
    if (!job?.read?.shifts) return;
    handToBatch(
      stationId ?? "",
      [
        ...job.read.shifts.reports.map((r) => `${longShift(r.key)}\n${r.text}`),
        ...job.read.shifts.months.map((m) => m.text),
      ].join("\n\n"),
    );
    navigateToTab("sales", { intake: `b${job.id}` });
    setOpenId(null);
  };
  const openNotebook = () => {
    if (!job) return;
    navigateToTab("sales", { intake: `n${job.id}`, files: [job.file] });
    patch(job.id, {
      read: { ...job.read!, notebook: false },
      ...(job.read!.items.length || job.read!.shifts
        ? {}
        : { state: "saved" as const, saved: [] }),
    });
    setOpenId(null);
  };

  const dismiss = (id: number) =>
    setJobs((all) => all.filter((j) => j.id !== id));
  const what = (j: Job) =>
    [
      summary(j.read?.items.filter((i) => !j.off.has(i.id)) ?? []),
      j.read?.shifts ? "shift reports" : "",
      j.read?.notebook ? "a shift page" : "",
    ]
      .filter(Boolean)
      .join(", ");
  const bars = jobs.filter(
    (j) =>
      (j.state === "waiting" && j.asked) ||
      j.state === "reading" ||
      // Everything in it is saved already: nothing to say, unless asked.
      (j.state === "found" && (j.asked || what(j))) ||
      (j.state === "saved" && j.saved?.length) ||
      (j.state === "empty" && j.asked),
  );

  const groups = (Object.keys(KINDS) as IntakeKind[])
    .map(
      (k) => [k, job?.read?.items.filter((i) => i.kind === k) ?? []] as const,
    )
    .filter(([, x]) => x.length);

  return createPortal(
    <>
      {bars.length > 0 && !job && (
        <div
          className="fixed bottom-20 left-3 right-20 z-[60] space-y-2 sm:right-auto sm:w-96 md:bottom-4"
          data-testid="intake-bar"
        >
          {bars.slice(-3).map((j) => (
            <div
              key={j.id}
              role="status"
              className="flex items-start gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-900 shadow-lg dark:border-gray-700 dark:bg-gray-900 dark:text-white"
            >
              {j.state === "reading" || j.state === "waiting" ? (
                <Loader2 size={18} className="mt-0.5 shrink-0 animate-spin" />
              ) : (
                <FileSearch size={18} className="mt-0.5 shrink-0" />
              )}
              <div className="min-w-0 flex-1 break-words">
                {(j.state === "reading" || j.state === "waiting") &&
                  `Reading ${j.file.name}${j.step ? `, ${j.step}` : ""}`}
                {j.state === "empty" &&
                  (j.failed?.[0] ??
                    `Nothing to save was found in ${j.file.name}. Try a sharper photo of the whole page.`)}
                {j.state === "found" && (
                  <>
                    <p>
                      {j.file.name} has{" "}
                      {what(j) || "only records that are saved already"}.
                    </p>
                    <button
                      type="button"
                      className="mt-1 min-h-11 font-semibold text-blue-700 underline dark:text-blue-300"
                      onClick={() => setOpenId(j.id)}
                    >
                      Check and save
                    </button>
                  </>
                )}
                {j.state === "saved" && (
                  <>
                    <p>Saved from {j.file.name}:</p>
                    <ul>
                      {j.saved!.map((s) => (
                        <li key={s.kind}>
                          <button
                            type="button"
                            className="min-h-9 text-left text-blue-700 underline dark:text-blue-300"
                            onClick={() =>
                              s.kind === "shift"
                                ? navigateToTab("sales")
                                : navigateToTab(
                                    KINDS[s.kind].tab,
                                    KINDS[s.kind].subTab
                                      ? {
                                          subTab: KINDS[s.kind].subTab,
                                          view: KINDS[s.kind].subTab,
                                        }
                                      : undefined,
                                  )
                            }
                          >
                            {s.count}{" "}
                            {s.kind === "shift"
                              ? `shift${s.count === 1 ? "" : "s"}, in Sales Tracking`
                              : `${s.count === 1 ? KINDS[s.kind].one : KINDS[s.kind].many}, in ${KINDS[s.kind].place}`}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
              {j.state !== "reading" && (
                <button
                  type="button"
                  aria-label="Close"
                  className="-m-1 p-2"
                  onClick={() => dismiss(j.id)}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {job?.read && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="intake-title"
            className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-t-2xl bg-white text-gray-900 dark:bg-gray-800 dark:text-white sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-gray-200 p-4 dark:border-gray-700">
              <div className="min-w-0">
                <h2 id="intake-title" className="break-words text-lg font-bold">
                  Found in {job.file.name}
                </h2>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  Compare with the paper, then save. Each entry goes to its own
                  tab on all your devices.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                className="p-2"
                onClick={() => setOpenId(null)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              {job.read.onDevice && (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
                  The AI reader did not answer, so this was read on your device,
                  which is less accurate. Check every figure.
                </p>
              )}
              {job.read.remark && (
                <p className="text-sm text-gray-700 dark:text-gray-200">
                  {job.read.remark}
                </p>
              )}
              {job.wanted && !groups.some(([k]) => k === job.wanted) && (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
                  No {KINDS[job.wanted].one} was found in this file, only what
                  is listed here.
                </p>
              )}
              {!!job.saved?.length && (
                <p role="status" className="text-sm">
                  Saved so far:{" "}
                  {job.saved
                    .map((s) =>
                      s.kind === "shift"
                        ? `${s.count} shifts`
                        : `${s.count} ${s.count === 1 ? KINDS[s.kind].one : KINDS[s.kind].many}`,
                    )
                    .join(", ")}
                  . What is left needs something from you.
                </p>
              )}
              {job.failed?.map((x) => (
                <p
                  key={x}
                  role="alert"
                  className="text-sm text-red-700 dark:text-red-300"
                >
                  {x}
                </p>
              ))}
              {groups.map(([k, items]) => (
                <section key={k} data-kind={k}>
                  <h3 className="mb-2 font-semibold">
                    {KINDS[k].place} ({items.length})
                  </h3>
                  <ul className="space-y-2">
                    {items.slice(0, 200).map((i) => {
                      const stock =
                        k === "product" ? productOf(data.products, i) : null;
                      return (
                        <Entry
                          key={i.id}
                          item={i}
                          on={!job.off.has(i.id)}
                          saved={!!findSaved(i, data)}
                          fuels={fuels}
                          note={
                            k === "permit"
                              ? [
                                  i.extra?.page ? `Page ${i.extra.page}.` : "",
                                  renewedBy(i, data.permits)
                                    ? `Renews the one that ran out on ${renewedBy(i, data.permits).expiryDate}.`
                                    : "",
                                ]
                                  .filter(Boolean)
                                  .join(" ")
                              : k === "business"
                                ? "Goes over what Settings has now, and on every receipt and invoice from then on."
                                : k !== "product"
                                  ? undefined
                                  : stock
                                    ? `In stock now: ${Number(stock.stock_quantity) || 0}.`
                                    : "New product."
                          }
                          onToggle={() => toggle(i.id)}
                          onEdit={(key, v) => edit(i, key, v)}
                        />
                      );
                    })}
                  </ul>
                  {items.length > 200 && (
                    <p className="mt-2 text-sm">
                      And {items.length - 200} more, saved with the rest.
                    </p>
                  )}
                </section>
              ))}
              {plan && (
                <section data-kind="shift">
                  <h3 className="mb-2 font-semibold">
                    Sales Record Tracking ({plan.items.length})
                  </h3>
                  <ul className="space-y-2">
                    {plan.items.map((s) => (
                      <li
                        key={s.key}
                        className="flex items-start gap-3 rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-700"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-5 w-5"
                          aria-label={`Save ${longShift(s.key)}`}
                          disabled={s.status !== "new"}
                          checked={s.status === "new" && !job.off.has(s.key)}
                          onChange={() => toggle(s.key)}
                        />
                        <span>
                          {longShift(s.key)}, {fmt(s.total)} Ksh.{" "}
                          {s.status === "same"
                            ? "Already saved."
                            : s.status === "different"
                              ? "Saved with other figures."
                              : s.status === "blocked"
                                ? s.errors[0]
                                : s.warnings[0]}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="btn btn-outline mt-2"
                    onClick={openShifts}
                  >
                    Compare in Batch entry
                  </button>
                </section>
              )}
              {job.read.notebook && (
                <section data-kind="notebook" className="text-sm">
                  <h3 className="mb-2 font-semibold">A shift notebook page</h3>
                  <p>Close Shift reads these together with the shift before.</p>
                  <button
                    type="button"
                    className="btn btn-outline mt-2"
                    onClick={openNotebook}
                  >
                    Read it in Close Shift
                  </button>
                </section>
              )}
            </div>
            <div className="border-t border-gray-200 p-4 dark:border-gray-700">
              {unfinished.length > 0 && (
                <p className="mb-2 text-sm text-amber-800 dark:text-amber-200">
                  {unfinished.length} ticked{" "}
                  {unfinished.length === 1
                    ? "entry still needs"
                    : "entries still need"}{" "}
                  something filled in.
                </p>
              )}
              <button
                type="button"
                className="btn btn-primary w-full justify-center py-3"
                disabled={
                  saving ||
                  chosen.length - unfinished.length + newShifts.length === 0
                }
                onClick={() => void save()}
              >
                {saving
                  ? "Saving"
                  : `Save ${chosen.length - unfinished.length + newShifts.length} to their tabs`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}

/**
 * Names that are written in several ways: finding them, joining them in all
 * records, and taking that back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import {
  joinedAccounts,
  joinedSheets,
  joinedSuppliers,
  moved,
  PLACES,
  renamedRows,
  restoredRows,
  seenNames,
  splitSheets,
  type Change,
} from "@/react-app/lib/name-places";
import {
  EMPTY_BOOK,
  findGroups,
  NAMES_KEY,
  nameKey,
  namesVersion,
  onNames,
  pairKey,
  type NameBook,
  type NameGroup,
  type NameKind,
  type NameLink,
  type SeenName,
} from "@/react-app/lib/names";

type Row = Record<string, any>;

/** A correction, with what is needed to take it back. */
export interface NameFix {
  id: string;
  at: string;
  kind: NameKind;
  right: string;
  from: string[];
  records: number;
  changes: Change[];
  /** Whole entries that were joined into one. */
  removed: Array<{ store: string; rows: Row[]; keep: string }>;
  sheets?: Record<string, Row>;
  /** Links that went into the new one. */
  links?: NameLink[];
  /** Too many records to keep what they were. */
  final?: boolean;
}
const FIXES_KEY = "name_fixes";
const KEPT = 12;
/** Kept with a correction so that it can be taken back. */
const MOST_CHANGES = 6000;

/** The link book, tidy whatever was saved. */
export const bookOf = (v: NameBook | null | undefined): NameBook => ({
  links: Array.isArray(v?.links)
    ? v.links.filter((l) => l?.name && Array.isArray(l.others))
    : [],
  apart: Array.isArray(v?.apart) ? v.apart : [],
  correct: v?.correct !== false,
});

/** Draws again when somebody links names. */
export function useNamesVersion(): number {
  const [v, set] = useState(namesVersion);
  useEffect(() => {
    set(namesVersion());
    const stop = onNames(() => set(namesVersion()));
    return stop;
  }, []);
  return v;
}

async function readAll(stationId: string, full: boolean) {
  const lists: Record<string, unknown> = {};
  await Promise.all(
    PLACES.map(async (p) => {
      lists[p.key] = await cloudStorageService
        .get<unknown>(p.key, stationId)
        .catch(() => null);
    }),
  );
  if (!full) return { lists, products: [] };
  const products = await import("@/supabase/client")
    .then(({ getSupabaseClient }) =>
      getSupabaseClient()
        .from("products")
        .select("name, category")
        .eq("station_id", stationId)
        .eq("is_active", true)
        .limit(2000),
    )
    .then(({ data }) => data || [])
    .catch(() => []);
  return { lists, products };
}

/** `full` also reads the stock, and looks again after every change. */
export function useNames(full = false) {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data: saved, setData: setBook } = useCloudKV<NameBook | null>(
    NAMES_KEY,
    stationId,
    null,
  );
  const { data: savedFixes, setData: setFixes } = useCloudKV<NameFix[]>(
    FIXES_KEY,
    stationId,
    [],
  );
  const fixes = useMemo(
    () => (Array.isArray(savedFixes) ? savedFixes : []),
    [savedFixes],
  );
  const book = useMemo(() => bookOf(saved), [saved]);
  const version = useNamesVersion();
  const now = useRef(state);
  now.current = state;
  const looked = useRef(0);
  const [seen, setSeen] = useState<SeenName[] | null>(null);

  const look = useCallback(async () => {
    if (!stationId) return;
    const { lists, products } = await readAll(stationId, full);
    looked.current = Date.now();
    setSeen(seenNames(lists, now.current, products));
  }, [stationId, full]);
  useEffect(() => {
    setSeen(null);
    void look();
    let t: ReturnType<typeof setTimeout>;
    const again = () => {
      clearTimeout(t);
      const wait = full ? 2500 : looked.current + 120_000 - Date.now();
      t = setTimeout(() => void look(), Math.max(2500, wait));
    };
    window.addEventListener("fuelpro:activity", again);
    return () => {
      clearTimeout(t);
      window.removeEventListener("fuelpro:activity", again);
    };
  }, [look, full]);

  const groups = useMemo(
    () => (seen ? findGroups(seen, book) : []),
    // `version`: the links decide what is one name already.
    [seen, book, version], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Newest saved list, changed and saved again. */
  const change = async (
    key: string,
    edit: (rows: Row[]) => Row[],
  ): Promise<void> => {
    const list = await cloudStorageService.getStationAuthoritative<Row[]>(
      key,
      stationId!,
    );
    if (!Array.isArray(list)) return;
    const next = edit(list);
    if (next !== list)
      await cloudStorageService.set(key, next, stationId, {
        throwOnFailure: true,
      });
  };

  /** One name for all of them, in every record. */
  const join = async (
    kind: NameKind,
    names: string[],
    right: string,
  ): Promise<NameFix> => {
    if (!stationId) throw new Error("Choose a station first.");
    const from = names.filter((n) => n !== right);
    const all = [...new Set([right, ...names])];
    const fix: NameFix = {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      kind,
      right,
      from,
      records: 0,
      changes: [],
      removed: [],
    };

    // First the links: a record that is saved later under the old name still
    // counts for the right one.
    setBook((b) => {
      const old = bookOf(b);
      const keys = new Set(all.map((n) => nameKey(kind, n)));
      const mine = old.links.filter(
        (l) =>
          l.kind === kind &&
          [l.name, ...l.others].some((n) => keys.has(nameKey(kind, n))),
      );
      fix.links = mine;
      const others = [
        ...new Set([...from, ...mine.flatMap((l) => [l.name, ...l.others])]),
      ].filter((n) => n !== right);
      return {
        ...old,
        links: [
          ...old.links.filter((l) => !mine.includes(l)),
          { id: fix.id, kind, name: right, others, at: fix.at },
        ],
      };
    });

    if (kind === "customer") {
      let keep = "";
      let gone: string[] = [];
      await change("credit_accounts", (rows) => {
        const j = joinedAccounts(rows, all, right);
        if (!j.keep) return rows;
        keep = j.keep;
        gone = j.removed.map((r) => String(r.id)).filter((x) => x !== keep);
        fix.removed.push({ store: "credit_accounts", rows: j.removed, keep });
        return j.rows;
      });
      if (keep)
        await change("credit_transactions", (rows) => {
          const m = moved("credit_transactions", rows, "accountId", gone, keep);
          fix.changes.push(...m.changes);
          return m.rows;
        });
    }
    if (kind === "supplier") {
      let keep = "";
      let gone: string[] = [];
      await change("suppliers_data", (rows) => {
        const j = joinedSuppliers(rows, all, right);
        if (!j.keep) return rows;
        keep = j.keep;
        gone = j.removed.map((r) => String(r.id)).filter((x) => x !== keep);
        fix.removed.push({ store: "suppliers_data", rows: j.removed, keep });
        return j.rows;
      });
      if (keep)
        await change("purchase_orders", (rows) => {
          const m = moved("purchase_orders", rows, "supplierId", gone, keep);
          fix.changes.push(...m.changes);
          return m.rows;
        });
    }
    for (const p of PLACES) {
      const fields = p.fields.filter((f) => f[1] === kind).map((f) => f[0]);
      if (!fields.length) continue;
      await change(p.key, (rows) => {
        const r = renamedRows(p.key, rows, fields, from, right);
        fix.changes.push(...r.changes);
        return r.rows;
      });
    }

    // What the whole app holds open.
    const s = now.current as Row;
    const loads = renamedRows(
      "offloadingRecords",
      s.offloadingRecords || [],
      kind === "supplier"
        ? ["supplier"]
        : kind === "driver"
          ? ["driverName"]
          : kind === "vehicle"
            ? ["truckReg"]
            : [],
      from,
      right,
    );
    if (loads.changes.length) {
      fix.changes.push(...loads.changes);
      dispatch({
        type: "SET_OFFLOADING_RECORDS",
        payload: loads.rows as never,
      });
    }
    if (kind === "customer") {
      const invoices = { ...(s.invoices || {}) };
      let n = 0;
      for (const [no, inv] of Object.entries(invoices) as Array<
        [string, Row]
      >) {
        const is = String(
          inv?.customer?.name || inv?.customerName || "",
        ).trim();
        if (!from.includes(is)) continue;
        n++;
        fix.changes.push({
          store: "invoices",
          id: no,
          field: "customer",
          old: is,
        });
        invoices[no] = {
          ...inv,
          ...(inv.customer && { customer: { ...inv.customer, name: right } }),
          ...(inv.customerName && { customerName: right }),
        };
      }
      if (n) dispatch({ type: "SET_INVOICES", payload: invoices });
      const j = joinedSheets(s, all, right);
      if (j) {
        fix.sheets = j.removed;
        dispatch({ type: "SET_CLIENTS", payload: j.clients });
        if (all.includes(String(s.deliveredTo || "").trim())) {
          const { columns, rows, totals } = j.clients[j.key];
          dispatch({
            type: "SET_DELIVERY_DATA",
            payload: { columns, rows, totals } as never,
          });
          dispatch({
            type: "SET_DELIVERY_INFO",
            payload: {
              deliveredTo: right,
              totalOrder: s.totalOrder || "",
            } as never,
          });
        }
      }
    }
    if (kind === "vehicle") {
      const wrong = new Set(from);
      const clean = (rows: Row[]) =>
        rows.map((r) =>
          wrong.has(String(r?.reg || "").trim()) ? { ...r, reg: right } : r,
        );
      const clients: Record<string, Row> = {};
      let touched = false;
      for (const [k, c] of Object.entries(s.clients || {}) as Array<
        [string, Row]
      >) {
        const hit =
          Array.isArray(c?.rows) &&
          c.rows.some((r: Row) => wrong.has(String(r?.reg || "").trim()));
        touched ||= hit;
        clients[k] = hit ? { ...c, rows: clean(c.rows) } : c;
        if (hit)
          for (const r of c.rows)
            if (r._id && wrong.has(String(r.reg || "").trim()))
              fix.changes.push({
                store: "clients",
                id: r._id,
                field: "reg",
                old: r.reg,
              });
      }
      if (touched) dispatch({ type: "SET_CLIENTS", payload: clients });
      if (
        s.deliveryData?.rows?.some((r: Row) =>
          wrong.has(String(r?.reg || "").trim()),
        )
      )
        dispatch({
          type: "SET_DELIVERY_DATA",
          payload: {
            ...s.deliveryData,
            rows: clean(s.deliveryData.rows),
          } as never,
        });
    }
    if (kind === "category") {
      const { getSupabaseClient } = await import("@/supabase/client");
      const { error } = await getSupabaseClient()
        .from("products")
        .update({ category: right })
        .eq("station_id", stationId)
        .in("category", from);
      if (error) throw new Error("The products were not changed.");
    }

    fix.records =
      fix.changes.length + (fix.sheets ? Object.keys(fix.sheets).length : 0);
    if (fix.changes.length > MOST_CHANGES) {
      fix.changes = [];
      fix.final = true;
    }
    setFixes((l) => [fix, ...(Array.isArray(l) ? l : [])].slice(0, KEPT));
    void look();
    return fix;
  };

  /** Back to how it was written before. */
  const undo = async (fix: NameFix): Promise<void> => {
    if (!stationId) return;
    setBook((b) => {
      const old = bookOf(b);
      return {
        ...old,
        links: [
          ...old.links.filter((l) => l.id !== fix.id),
          ...(fix.links || []),
        ],
      };
    });
    for (const r of fix.removed)
      await change(r.store, (rows) => {
        const i = rows.findIndex((x) => String(x.id) === r.keep);
        const back = r.rows.filter((x) => String(x.id) !== r.keep);
        const first = r.rows.find((x) => String(x.id) === r.keep)!;
        // What was bought or paid since stays with the first account.
        const plus = (f: string) =>
          (Number(rows[i]?.[f]) || 0) -
          r.rows.reduce((n, x) => n + (Number(x[f]) || 0), 0);
        const restored =
          r.store === "credit_accounts"
            ? {
                ...first,
                balanceUsed:
                  (Number(first.balanceUsed) || 0) + plus("balanceUsed"),
                totalPayments:
                  (Number(first.totalPayments) || 0) + plus("totalPayments"),
                totalPurchases:
                  (Number(first.totalPurchases) || 0) + plus("totalPurchases"),
              }
            : first;
        return [
          ...rows.slice(0, Math.max(0, i)),
          restored,
          ...back,
          ...rows.slice(i + 1),
        ];
      });
    const by = new Map<string, Change[]>();
    for (const c of fix.changes)
      by.set(c.store, [...(by.get(c.store) || []), c]);
    const s = now.current as Row;
    for (const [store, list] of by) {
      if (store === "offloadingRecords")
        dispatch({
          type: "SET_OFFLOADING_RECORDS",
          payload: restoredRows(
            s.offloadingRecords || [],
            list,
            fix.right,
          ) as never,
        });
      else if (store === "invoices") {
        const invoices = { ...(s.invoices || {}) };
        for (const c of list) {
          const inv = invoices[c.id] as Row | undefined;
          if (!inv) continue;
          invoices[c.id] = {
            ...inv,
            ...(inv.customer && {
              customer: { ...inv.customer, name: c.old as string },
            }),
            ...(inv.customerName && { customerName: c.old }),
          };
        }
        dispatch({ type: "SET_INVOICES", payload: invoices });
      } else if (store === "clients") {
        const old = new Map(list.map((c) => [c.id, c.old]));
        const put = (rows: Row[]) =>
          rows.map((r) =>
            old.has(r._id) && r.reg === fix.right
              ? { ...r, reg: old.get(r._id) }
              : r,
          );
        dispatch({
          type: "SET_CLIENTS",
          payload: Object.fromEntries(
            (Object.entries(s.clients || {}) as Array<[string, Row]>).map(
              ([k, c]) => [
                k,
                Array.isArray(c?.rows) ? { ...c, rows: put(c.rows) } : c,
              ],
            ),
          ),
        });
        if (s.deliveryData?.rows)
          dispatch({
            type: "SET_DELIVERY_DATA",
            payload: {
              ...s.deliveryData,
              rows: put(s.deliveryData.rows),
            } as never,
          });
      } else await change(store, (rows) => restoredRows(rows, list, fix.right));
    }
    if (fix.sheets) {
      const clients = splitSheets(s.clients || {}, fix.right, fix.sheets);
      dispatch({ type: "SET_CLIENTS", payload: clients });
      if (s.deliveredTo === fix.right) {
        const [k, c] = (Object.entries(fix.sheets) as Array<[string, Row]>)[0];
        const open = clients[k] || c;
        dispatch({
          type: "SET_DELIVERY_DATA",
          payload: {
            columns: open.columns,
            rows: open.rows,
            totals: open.totals,
          } as never,
        });
        dispatch({
          type: "SET_DELIVERY_INFO",
          payload: {
            deliveredTo: open.deliveredTo || k,
            totalOrder: s.totalOrder || "",
          } as never,
        });
      }
    }
    setFixes((l) => (l || []).filter((x) => x.id !== fix.id));
    void look();
  };

  const keepApart = (g: NameGroup) =>
    setBook((b) => {
      const old = bookOf(b);
      const pairs: string[] = [];
      for (const a of g.names)
        for (const c of g.names)
          if (nameKey(g.kind, a.name) < nameKey(g.kind, c.name))
            pairs.push(pairKey(g.kind, a.name, c.name));
      return { ...old, apart: [...new Set([...old.apart, ...pairs])] };
    });
  const unlink = (id: string) =>
    setBook((b) => {
      const old = bookOf(b);
      return { ...old, links: old.links.filter((l) => l.id !== id) };
    });

  return {
    stationId,
    book: book || EMPTY_BOOK,
    setCorrect: (on: boolean) =>
      setBook((b) => ({ ...bookOf(b), correct: on })),
    seen,
    groups,
    fixes,
    join,
    undo,
    keepApart,
    addApart: (pair: string) =>
      setBook((b) => {
        const old = bookOf(b);
        return { ...old, apart: [...new Set([...old.apart, pair])] };
      }),
    unlink,
    look,
  };
}

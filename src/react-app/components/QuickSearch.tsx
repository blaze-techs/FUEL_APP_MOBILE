/**
 * The search palette (Ctrl+K, or Cmd+K on a Mac): pages and their parts,
 * actions, the station's own records, and movies.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Clock,
  FileSearch,
  Film,
  Layout,
  Search,
  X,
  Zap,
} from "lucide-react";
import Teleport from "@/react-app/components/ui/Teleport";
import { useFuel } from "@/react-app/context/FuelContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useStations } from "@/react-app/context/StationContext";
import {
  navigateToTab,
  switchToTab,
} from "@/react-app/lib/mpesa-integration-service";
import { loadSearchRecords } from "@/react-app/lib/search-records";
import {
  findInPage,
  searchSite,
  type SearchHit,
} from "@/react-app/lib/site-search";
import {
  searchMovies,
  type MovieItem,
} from "@/react-app/services/MovieService";

const RECENT = "fuelpro_recent_search";
export const OPEN_SEARCH = "fuelpro:search";
const readRecent = (): SearchHit[] => {
  try {
    const l = JSON.parse(localStorage.getItem(RECENT) || "[]");
    return Array.isArray(l) ? l.slice(0, 5) : [];
  } catch {
    return [];
  }
};
const START = ["pos", "sales", "invoice", "credit", "inventory", "reports"];
const ICON = {
  Recent: Clock,
  Actions: Zap,
  Pages: Layout,
  "Your records": FileSearch,
} as const;
const mac =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform || "");

type Row =
  { kind: "hit"; hit: SearchHit } | { kind: "movie"; movie: MovieItem };

export default function QuickSearch() {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [recent, setRecent] = useState<SearchHit[]>([]);
  const [records, setRecords] = useState<SearchHit[]>([]);
  const [movies, setMovies] = useState<MovieItem[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);

  const show = useCallback(() => {
    before.current = document.activeElement as HTMLElement | null;
    setQuery("");
    setAt(0);
    setRecent(readRecent());
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    setOpen(false);
    before.current?.focus?.();
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) hide();
        else show();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener(OPEN_SEARCH, show);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener(OPEN_SEARCH, show);
    };
  }, [open, show, hide]);

  // The records are read when the palette opens, not before.
  const invoices = state.invoices;
  const stationId = currentStation?.id;
  useEffect(() => {
    if (!open) return;
    let on = true;
    void loadSearchRecords(stationId, invoices).then(
      (r) => on && setRecords(r),
    );
    const t = setTimeout(() => input.current?.focus(), 30);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [open, stationId, invoices]);

  useEffect(() => {
    const q = query.trim();
    setMovies([]);
    if (!open || q.length < 3) return;
    let on = true;
    const t = setTimeout(() => {
      searchMovies(q)
        .then((m) => on && setMovies(m.slice(0, 4)))
        .catch(() => {});
    }, 450);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [query, open]);

  const { canAccessTab } = usePermissions();
  const all = state.tabConfigurations;
  // Nobody finds here what they may not open.
  const tabs = useMemo(
    () => (all || []).filter((t) => canAccessTab(t.id)),
    [all, canAccessTab],
  );
  const rows = useMemo<Row[]>(() => {
    if (!open) return [];
    const hits = query.trim()
      ? searchSite(query, tabs, records)
      : [
          ...recent.map((h) => ({ ...h, group: "Recent" as const })),
          ...START.map((id) => tabs.find((t) => t.id === id))
            .filter((t) => !!t)
            .map((t) => ({
              id: `tab-${t.id}`,
              group: "Pages" as const,
              label: t.label,
              note: t.description,
              tab: t.id,
            })),
        ];
    return [
      ...hits.map((hit) => ({ kind: "hit" as const, hit })),
      ...movies.map((movie) => ({ kind: "movie" as const, movie })),
    ];
  }, [open, query, tabs, records, recent, movies]);

  const choose = (row: Row | undefined) => {
    if (!row) return;
    setOpen(false);
    if (row.kind === "movie") {
      navigateToTab("news", { subTab: "movies", movieTitle: row.movie.name });
      return;
    }
    const { hit } = row;
    try {
      localStorage.setItem(
        RECENT,
        JSON.stringify(
          [hit, ...readRecent().filter((r) => r.id !== hit.id)].slice(0, 5),
        ),
      );
    } catch {
      /* the search works without a memory */
    }
    if (hit.subTab) navigateToTab(hit.tab, { subTab: hit.subTab });
    else switchToTab(hit.tab);
    if (hit.find) findInPage(hit.find);
  };

  useEffect(() => {
    list.current
      ?.querySelector(`[data-row="${at}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const onKey = (e: React.KeyboardEvent) => {
    const last = rows.length - 1;
    if (e.key === "ArrowDown") setAt((n) => (n >= last ? 0 : n + 1));
    else if (e.key === "ArrowUp") setAt((n) => (n <= 0 ? last : n - 1));
    else if (e.key === "Enter") choose(rows[at]);
    else if (e.key === "Escape") hide();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const keys = mac ? "⌘K" : "Ctrl K";
  return (
    <>
      <button
        type="button"
        onClick={show}
        className="flex h-9 min-w-9 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-gray-100 px-2.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 dark:border-white/10 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10"
        aria-label={`Search (${keys})`}
        title={`Search (${keys})`}
      >
        <Search size={15} />
        <span className="hidden xl:inline">Search</span>
        <kbd className="hidden rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[10px] text-gray-500 dark:border-white/10 dark:bg-white/10 dark:text-gray-400 xl:inline-block">
          {keys}
        </kbd>
      </button>
      {open && (
        <Teleport>
          <div
            className="fixed inset-0 z-[120] flex items-start justify-center bg-black/60 p-3 pt-[max(12px,env(safe-area-inset-top))] sm:pt-[12vh]"
            onClick={hide}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Search"
              className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 border-b border-gray-200 px-4 py-2 dark:border-gray-700">
                <Search size={18} className="shrink-0 text-gray-500" />
                <input
                  ref={input}
                  type="text"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="search-results"
                  aria-activedescendant={
                    rows.length ? `search-row-${at}` : undefined
                  }
                  aria-label="Search pages, records and movies"
                  autoComplete="off"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setAt(0);
                  }}
                  onKeyDown={onKey}
                  placeholder="A page, customer, invoice, product or movie"
                  className="min-w-0 flex-1 bg-transparent py-2 text-base text-gray-900 outline-none placeholder:text-gray-500 dark:text-white"
                />
                <button
                  type="button"
                  onClick={hide}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10"
                  aria-label="Close search"
                >
                  <X size={18} />
                </button>
              </div>
              <div
                ref={list}
                id="search-results"
                role="listbox"
                aria-label="Results"
                className="min-h-0 flex-1 overflow-y-auto p-2"
              >
                {rows.length === 0 && (
                  <p className="px-4 py-8 text-center text-sm text-gray-600 dark:text-gray-300">
                    Nothing fits “{query}”. Try a shorter word.
                  </p>
                )}
                {rows.map((row, n) => {
                  const group =
                    row.kind === "movie" ? "Movies and TV" : row.hit.group;
                  const above = rows[n - 1];
                  const last =
                    above &&
                    (above.kind === "movie"
                      ? "Movies and TV"
                      : above.hit.group);
                  const Icon =
                    row.kind === "movie" ? Film : ICON[row.hit.group];
                  const label =
                    row.kind === "movie" ? row.movie.name : row.hit.label;
                  const note =
                    row.kind === "movie"
                      ? [
                          row.movie.year,
                          row.movie.type === "tv" ? "Series" : "Movie",
                        ]
                          .filter(Boolean)
                          .join(", ")
                      : row.hit.note;
                  return (
                    <div
                      key={
                        row.kind === "movie"
                          ? `m-${row.movie.id}`
                          : `${row.hit.group}-${row.hit.id}`
                      }
                    >
                      {group !== last && (
                        <p className="px-3 pb-1 pt-2 text-xs font-semibold text-gray-500 dark:text-gray-400">
                          {group}
                        </p>
                      )}
                      <button
                        type="button"
                        id={`search-row-${n}`}
                        data-row={n}
                        role="option"
                        aria-selected={n === at}
                        tabIndex={-1}
                        onClick={() => choose(row)}
                        onMouseMove={() => n !== at && setAt(n)}
                        className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left ${
                          n === at ? "bg-gray-100 dark:bg-white/10" : ""
                        }`}
                      >
                        <Icon
                          size={17}
                          className="shrink-0 text-gray-500 dark:text-gray-400"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900 dark:text-white">
                            {label}
                          </span>
                          {note && (
                            <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
                              {note}
                            </span>
                          )}
                        </span>
                        {n === at && (
                          <ArrowRight
                            size={15}
                            className="shrink-0 text-gray-500"
                          />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
              <p className="hidden border-t border-gray-200 px-4 py-2 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-400 sm:block">
                Arrow keys to move, Enter to open, Esc to close.
              </p>
            </div>
          </div>
        </Teleport>
      )}
    </>
  );
}

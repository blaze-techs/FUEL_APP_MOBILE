/**
 * The public page of the station: its settings, what is online now, and
 * putting it online. All screens that show it share one copy, so going from
 * one to the other asks the server nothing again.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  CLOUD_KEYS,
  type LoyaltySettings,
} from "@/react-app/lib/forecourt-features";
import {
  buildPublishedMiniSite,
  fetchMiniSiteViewStats,
  fetchPublishedMiniSite,
  normalizeMiniSiteConfig,
  pageText,
  publishMiniSite,
  resolveUniqueSlug,
  seedMiniSiteConfig,
  stationFacts,
  unpublishMiniSite,
  withFacts,
  type MiniSiteConfig,
  type MiniSiteContentSource,
  type PublishedMiniSite,
  type PublishedMiniSitePrice,
  type PublishedOffer,
} from "@/react-app/lib/mini-site-service";

type Stats = Awaited<ReturnType<typeof fetchMiniSiteViewStats>>;
interface Online {
  doc: PublishedMiniSite | null;
  stats: Stats;
  loading: boolean;
  at: number;
}

/* What is online, by address. Kept for a minute. */
const pages = new Map<string, Online>();
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((w) => w());
const EMPTY: Online = { doc: null, stats: null, loading: true, at: 0 };
const NONE: Online = { doc: null, stats: null, loading: false, at: 0 };
function put(slug: string, change: Partial<Online>) {
  pages.set(slug, { ...(pages.get(slug) ?? EMPTY), ...change });
  tell();
}
async function look(slug: string, force = false): Promise<void> {
  const had = pages.get(slug);
  if (had && !force && (had.loading || Date.now() - had.at < 60_000)) return;
  put(slug, { loading: true, at: Date.now() });
  const [doc, stats] = await Promise.all([
    fetchPublishedMiniSite(slug).catch(() => null),
    fetchMiniSiteViewStats(slug).catch(() => null),
  ]);
  put(slug, { doc, stats, loading: false, at: Date.now() });
}

/** Promotions of the loyalty programme that run today, in words. */
export function runningPromotions(
  s: LoyaltySettings | null | undefined,
  today = todayLocalISO(),
): PublishedOffer[] {
  return (s?.rules || [])
    .filter(
      (r) =>
        r.active &&
        r.label &&
        (!r.fromDate || r.fromDate <= today) &&
        (!r.toDate || r.toDate >= today),
    )
    .map((r) => {
      const points = Number(r.pointsPerLitre) * (Number(r.multiplier) || 1);
      return {
        title: r.label,
        text: `${points} ${points === 1 ? "point" : "points"} for every litre${r.fuelType ? ` of ${r.fuelType}` : ""}.`,
        from: r.fromDate || undefined,
        until: r.toDate || undefined,
      };
    });
}

export function useStationPage() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const fuels = useStationFuelTypes();
  const stationId = currentStation?.id;
  const { data: webStudio, loading: webLoading } = useCloudKV<
    MiniSiteContentSource["webStudio"]
  >("web_studio_content", stationId, undefined);
  const { data: promos, loading: promosLoading } =
    useCloudKV<LoyaltySettings | null>(CLOUD_KEYS.promoRules, stationId, null);
  const {
    data: saved,
    setData,
    loading: configLoading,
  } = useCloudKV<Partial<MiniSiteConfig> | null>(
    "mini_site_config",
    stationId,
    null,
  );

  const company = state.companyData;
  const facts = useMemo(
    () => stationFacts(currentStation, company),
    [currentStation, company],
  );

  /* ---- settings: typed here at once, saved a moment after the last key ---- */
  const [draft, setDraft] = useState<Partial<MiniSiteConfig> | null>(null);
  const waitingDraft = useRef<Partial<MiniSiteConfig> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const code = currentStation?.code;
  const config = useMemo(
    () =>
      seedMiniSiteConfig(
        { name: facts.name, code },
        normalizeMiniSiteConfig({ ...saved, ...draft }),
      ),
    [saved, draft, facts.name, code],
  );
  const now = useRef(config);
  now.current = config;
  const write = useRef(setData);
  write.current = setData;
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const change = waitingDraft.current;
    if (!change) return;
    waitingDraft.current = null;
    write.current((prev) => ({
      ...normalizeMiniSiteConfig({ ...now.current, ...prev, ...change }),
      updatedAt: Date.now(),
    }));
    setDraft(null);
  }, []);
  const update = useCallback(
    (change: Partial<MiniSiteConfig>) => {
      waitingDraft.current = {
        ...waitingDraft.current,
        ...change,
        // The page stays where it is until it is put online again.
        ...("slug" in change && { liveSlug: now.current.liveSlug }),
      };
      setDraft(waitingDraft.current);
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 900);
    },
    [flush],
  );
  // Nothing typed is lost when the screen or the app is left.
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush, stationId]);

  /* ---- what is online ---- */
  const liveSlug = config.liveSlug;
  const ready = !configLoading;
  const here = useSyncExternalStore(
    useCallback((cb: () => void) => {
      watchers.add(cb);
      return () => void watchers.delete(cb);
    }, []),
    () => (liveSlug ? (pages.get(liveSlug) ?? EMPTY) : NONE),
  );
  useEffect(() => {
    if (ready && liveSlug) void look(liveSlug);
  }, [ready, liveSlug]);
  const online = here.doc;

  const { activeFuelTypes, getPriceFor } = fuels;
  const prices = useMemo<PublishedMiniSitePrice[]>(
    () =>
      (activeFuelTypes || []).flatMap((f) => {
        const label = f.localName || f.name || "";
        const price = (label ? getPriceFor(label) : 0) || 0;
        return price > 0 ? [{ label, code: f.code, price, unit: "L" }] : [];
      }),
    [activeFuelTypes, getPriceFor],
  );
  const currency = resolveCurrencySymbol(
    company?.currency,
    currentStation?.currency,
  );
  /** Prices that changed since the page was last put online. */
  const oldPrices = online
    ? prices.filter(
        (p) =>
          online.prices.find((x) => x.label === p.label)?.price !== p.price,
      )
    : [];

  const source = useMemo<MiniSiteContentSource>(
    () => ({
      webStudio: webStudio || undefined,
      promotions: runningPromotions(promos),
      fuelPrices: prices,
      currencySymbol: currency,
      facts,
    }),
    [webStudio, promos, prices, currency, facts],
  );
  const page = useMemo(
    () => buildPublishedMiniSite(config, source),
    [config, source],
  );
  const loaded =
    ready && !webLoading && !promosLoading && !fuels.loading && !!stationId;
  const waiting = useMemo(
    () => !!online && loaded && pageText(page) !== pageText(online),
    [online, loaded, page],
  );

  const publish = async (change: Partial<MiniSiteConfig> = {}) => {
    flush();
    const old = online ? liveSlug : "";
    const wanted = normalizeMiniSiteConfig({ ...now.current, ...change });
    const address =
      old && old === wanted.slug
        ? old
        : await resolveUniqueSlug(wanted.slug, stationId);
    const next = normalizeMiniSiteConfig({
      ...wanted,
      slug: address,
      liveSlug: address,
      published: true,
      updatedAt: Date.now(),
    });
    const doc = buildPublishedMiniSite(next, source);
    // Online first: a page that says it is public must be public.
    if (!(await publishMiniSite(address, doc))) return false;
    put(address, { doc, loading: false, at: Date.now() });
    setData(next);
    // The old address leads to the new one, and shows no old figures.
    if (old && old !== address)
      void publishMiniSite(old, {
        ...doc,
        prices: [],
        slug: old,
        movedTo: address,
      });
    return true;
  };

  /** Only what the station says about itself; drafts stay where they are. */
  const refreshFacts = async () => {
    if (!online || !loaded || online.movedTo) return true;
    const doc = withFacts(online, page);
    if (pageText(doc) === pageText(online)) return true;
    const ok = await publishMiniSite(liveSlug, doc);
    if (ok) put(liveSlug, { doc, at: Date.now() });
    return ok;
  };
  const takeOff = async () => {
    if (!liveSlug || !(await unpublishMiniSite(liveSlug))) return false;
    put(liveSlug, { doc: null, loading: false, at: Date.now() });
    setData({ ...now.current, published: false, updatedAt: Date.now() });
    return true;
  };

  return {
    config,
    facts,
    page,
    online,
    /** The address that visitors use now. */
    liveSlug,
    loading: !ready || (!!liveSlug && here.loading && !here.doc),
    loaded,
    views: here.stats ? here.stats.views : null,
    stats: here.stats,
    prices,
    oldPrices,
    waiting,
    currency,
    update,
    publish,
    refreshFacts,
    takeOff,
    lookAgain: () => look(liveSlug, true),
  };
}

/** Keeps prices, name, contacts and logo on the page the same as the station's. */
export function usePageInStep(): void {
  const page = useStationPage();
  const { online, loaded, config } = page;
  const run = useRef(page.refreshFacts);
  run.current = page.refreshFacts;
  const failed = useRef(0);
  const want = useMemo(
    () =>
      online && loaded && config.inStep
        ? pageText(withFacts(online, page.page)) !== pageText(online)
        : false,
    [online, loaded, config.inStep, page.page],
  );
  useEffect(() => {
    // Not for everyone: a member may not change the page, and is not told.
    if (!want || Date.now() - failed.current < 600_000) return;
    const t = setTimeout(() => {
      void run
        .current()
        .then((ok) => {
          if (!ok) failed.current = Date.now();
        })
        .catch(() => {
          failed.current = Date.now();
        });
    }, 8_000);
    return () => clearTimeout(t);
  }, [want, page.page]);
}

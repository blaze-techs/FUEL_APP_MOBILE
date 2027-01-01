/**
 * The public page of the station: its settings, what is online now, and
 * putting the current prices and hours online.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import {
  buildPublishedMiniSite,
  fetchMiniSiteViewStats,
  fetchPublishedMiniSite,
  getCachedMiniSiteConfig,
  loadMiniSiteConfig,
  normalizeMiniSiteConfig,
  publishMiniSite,
  resolveUniqueSlug,
  saveMiniSiteConfig,
  seedMiniSiteConfig,
  type MiniSiteConfig,
  type MiniSiteContentSource,
  type PublishedMiniSite,
  type PublishedMiniSitePrice,
} from "@/react-app/lib/mini-site-service";

export function useStationPage() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const fuels = useStationFuelTypes();
  const stationId = currentStation?.id;
  const { data: webStudio } = useCloudKV<MiniSiteContentSource["webStudio"]>(
    "web_studio_content",
    stationId,
    undefined,
  );
  const seed = useCallback(
    (saved: MiniSiteConfig | null) =>
      seedMiniSiteConfig(
        {
          name: currentStation?.name || state.companyData?.name || "",
          code: currentStation?.code,
          location:
            currentStation?.location || state.companyData?.physicalAddress,
          phone: currentStation?.phone || state.companyData?.contacts,
          email: currentStation?.email || state.companyData?.email,
          logo: currentStation?.logo || state.companyData?.logo,
          country: currentStation?.country,
        },
        saved,
      ),
    [currentStation, state.companyData],
  );
  const [config, setConfig] = useState<MiniSiteConfig>(() =>
    seed(getCachedMiniSiteConfig(stationId)),
  );
  const [online, setOnline] = useState<PublishedMiniSite | null>(null);
  const [loading, setLoading] = useState(true);
  const [views, setViews] = useState<number | null>(null);

  useEffect(() => {
    let off = false;
    setLoading(true);
    setOnline(null);
    setViews(null);
    void (async () => {
      const saved = await loadMiniSiteConfig(stationId).catch(() => null);
      if (off) return;
      const next = seed(saved);
      setConfig(next);
      if (next.published && next.slug) {
        const [doc, stats] = await Promise.all([
          fetchPublishedMiniSite(next.slug),
          fetchMiniSiteViewStats(next.slug),
        ]);
        if (off) return;
        setOnline(doc);
        setViews(stats ? stats.views : null);
      }
      setLoading(false);
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationId]);

  const prices = useMemo<PublishedMiniSitePrice[]>(
    () =>
      (fuels.activeFuelTypes || []).flatMap((f) => {
        const label = f.localName || f.name || "";
        const price = label ? fuels.getPriceFor(label) : 0;
        return price > 0 ? [{ label, code: f.code, price, unit: "L" }] : [];
      }),
    [fuels],
  );
  const currency = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  /** Prices that changed since the page was last put online. */
  const oldPrices = online
    ? prices.filter(
        (p) =>
          online.prices.find((x) => x.label === p.label)?.price !== p.price,
      )
    : [];

  const build = (next: MiniSiteConfig) =>
    buildPublishedMiniSite(next, {
      webStudio: webStudio || undefined,
      fuelPrices: prices,
      currencySymbol: currency,
      logoUrl: currentStation?.logo || state.companyData?.logo,
      country: currentStation?.country,
      siteName: currentStation?.name || state.companyData?.name,
    });
  /** Lists of Web Studio that differ from what visitors see. */
  const lists = (d: PublishedMiniSite) =>
    JSON.stringify([
      d.blog,
      d.team,
      d.testimonials,
      d.faqs,
      d.gallery,
      d.careers,
    ]);
  const waiting = !!online && lists(build(config)) !== lists(online);

  const publish = async (change: Partial<MiniSiteConfig> = {}) => {
    const slug = online
      ? config.slug
      : await resolveUniqueSlug(config.slug, stationId);
    const next = normalizeMiniSiteConfig({
      ...config,
      ...change,
      slug,
      published: true,
      updatedAt: Date.now(),
    });
    const doc = build(next);
    // Online first: a page that says it is public must be public.
    if (!(await publishMiniSite(slug, doc))) return false;
    await saveMiniSiteConfig(next, stationId);
    setConfig(next);
    setOnline(doc);
    return true;
  };
  return {
    config,
    online,
    loading,
    views,
    prices,
    oldPrices,
    waiting,
    currency,
    publish,
  };
}

/**
 * Movies API (Vercel serverless)
 *
 * Reverse-engineered proxy for streamingunity.vip (a StreamingCommunity
 * mirror, an Inertia.js/Laravel SPA). The shared library
 * `api/_lib/streamingunity.ts` captures the full reverse-engineered contract
 * (the public GET pages whose HTML embeds an Inertia `data-page` JSON object).
 *
 * Why a server-side proxy: the upstream pages do NOT send CORS headers, so
 * browser-side fetches from fuel-app-mobile.pages.dev /
 * fuel-app-mobile.vercel.app are blocked. This function fetches server-side
 * (no CORS restriction), parses the embedded data-page JSON, filters to
 * MOVIES, and returns clean normalized JSON with permissive CORS headers.
 *
 * The client NEVER sees the upstream hostname — all requests go through
 * /api/movies, so there is zero upstream attribution in the UI.
 *
 * GET /api/movies?mode=catalog
 * GET /api/movies?mode=browse&slider=trending|latest|top10[&genre=N]
 * GET /api/movies?mode=search&q=X
 * GET /api/movies?mode=title&id=429&slug=avatar
 * GET /api/movies?mode=player&id=429[&episode=9977]
 */
import type { IncomingMessage, ServerResponse } from "http";
import {
  fetchSuPage,
  fetchSuPlayerUrl,
  fetchSuStreamInfo,
  filterPlayableTrailers,
  findYoutubeTrailerId,
  playableOnly,
  pickImage,
  suSliderPath,
  suGenrePath,
  suSearchPath,
  suTitlePath,
  suSeasonPath,
  SU_MOVIE_GENRES,
  type SuTitle,
} from "./_lib/streamingunity.js";
import {
  resolveVsembed,
  fetchVod,
  isVodTarget,
  type VsType,
} from "./_lib/vsembed.js";
import {
  isOlloflixSource,
  olloflixBrowse,
  olloflixCatalog,
  olloflixTitle,
  type OlloflixKind,
} from "./_lib/olloflix.js";

/**
 * vixcloud.co blocks Vercel/AWS serverless IPs (403) but allows Cloudflare
 * Workers. When the local vixcloud fetch is blocked, relay the (fresh,
 * token-bearing) embed URL to the Cloudflare Pages Function which fetches
 * vixcloud from a non-blocked IP and returns the parsed stream info.
 */
const CF_RELAY_BASE = "https://fuel-app-mobile.pages.dev/api/movies";

async function relayStreamsViaCloudflare(
  embedUrl: string,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(
      `${CF_RELAY_BASE}?mode=streams&embed=${encodeURIComponent(embedUrl)}`,
      { headers: { "User-Agent": "FuelPro-Movies-Relay/1.0" } },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { streams?: Record<string, unknown> };
    return data?.streams ?? null;
  } catch {
    return null;
  }
}

interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
}

function wrapRes(res: ServerResponse): ApiResponse {
  const r = res as ApiResponse;
  r.status = (code: number) => {
    res.statusCode = code;
    return r;
  };
  r.json = (body: unknown) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  };
  return r;
}

function parseQuery(req: IncomingMessage): Record<string, string> {
  const fullUrl = req.url || "";
  const idx = fullUrl.indexOf("?");
  if (idx < 0) return {};
  return Object.fromEntries(new URLSearchParams(fullUrl.slice(idx + 1)));
}

/** Normalize a raw title into the compact client shape. */
function normalizeTitle(t: SuTitle) {
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    type: t.type,
    score: t.score ?? null,
    age: t.age ?? null,
    seasonsCount: t.seasons_count ?? 0,
    year: (t.last_air_date || t.release_date || "").slice(0, 4) || null,
    poster: pickImage(t.images, "poster"),
    cover: pickImage(t.images, "cover"),
    background: pickImage(t.images, "background"),
    logo: pickImage(t.images, "logo"),
  };
}

// In-memory cache (per serverless instance, 5-min TTL). Player URLs are NOT
// cached (the vixcloud token is time-limited).
const cache = new Map<string, { data: unknown; ts: number }>();
const CACHE_TTL = 5 * 60 * 1000;

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const r = wrapRes(res);
  const q = parseQuery(req);

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "public, max-age=300");

  if (req.method === "OPTIONS") {
    r.status(204).end();
    return;
  }

  const mode = (q.mode as string) || "catalog";
  // `source=olloflix` selects the ADDITIONAL catalogue/playback source
  // (reverse-engineered from olloFlix). Absent/anything else keeps the
  // existing streamingunity source, so current behaviour is untouched.
  const ollo = isOlloflixSource(q.source);

  try {
    // ---- OLLOFLIX SOURCE: catalog / browse / search / title ----------------
    // Their catalogue APIs are proxied server-side so the client receives
    // clean JSON: no Adsterra script, no `/verify-locker.php` ad gate, no
    // redirect to their streaming host, and no upstream hostname.
    if (ollo) {
      if (mode === "catalog") {
        const payload = await olloflixCatalog();
        r.status(200).json(payload);
        return;
      }
      if (mode === "browse") {
        const payload = await olloflixBrowse({
          slider: q.slider || "popular",
          genre: q.genre ?? null,
          page: Number(q.page) || 1,
        });
        r.status(200).json(payload);
        return;
      }
      if (mode === "search") {
        const query = (q.q as string) || "";
        if (!query.trim()) {
          r.status(200).json({ titles: [], count: 0 });
          return;
        }
        const payload = await olloflixBrowse({
          query,
          page: Number(q.page) || 1,
        });
        r.status(200).json(payload);
        return;
      }
      if (mode === "title") {
        const id = Number(q.id);
        if (!Number.isInteger(id) || id <= 0) {
          r.status(400).json({ error: "Missing id", title: null });
          return;
        }
        const rawType = q.type;
        const kind: OlloflixKind =
          rawType === "tv" || rawType === "series" ? "series" : "movie";
        // Treat an ABSENT season as absent (see the Cloudflare twin: Number(null)
        // is 0, i.e. "Specials", which is never what a missing param means).
        const rawSeason = q.season;
        const seasonNum =
          rawSeason == null || String(rawSeason).trim() === ""
            ? Number.NaN
            : Number(rawSeason);
        const seasonArg = Number.isInteger(seasonNum) ? seasonNum : undefined;
        let title = await olloflixTitle(id, kind, seasonArg);
        // A caller that does not know the kind (the Movies UI knows it, but a
        // deep link or an older client may not) would get `null` for a series
        // id looked up as a movie, and vice versa. Try the other kind before
        // giving up — an explicit `type` is always honoured.
        if (!title && !rawType) {
          title = await olloflixTitle(
            id,
            kind === "series" ? "movie" : "series",
            seasonArg,
          );
        }
        r.status(200).json({ title });
        return;
      }
      // Every other mode (native/vod/streams/player) is provider-agnostic and
      // keyed by the TMDB id, which olloFlix titles carry — fall through.
    }

    // ---- PLAYER: return the fresh token-bearing vixcloud iframe URL ----
    if (mode === "player") {
      const id = q.id;
      if (!id) {
        r.status(400).json({ error: "Missing id", url: null });
        return;
      }
      const url = await fetchSuPlayerUrl(id, q.episode);
      r.status(200).json({ url });
      return;
    }

    // ---- NATIVE (vsembed): reverse-engineered, ad-free direct HLS ----------
    // The public mirror providers are gated by Turnstile + refuse sandboxes,
    // and the apps are littered with ads/popunders. We instead resolve the
    // WHOLE upstream chain server-side (Node/Workers run the ChaCha20 wasm
    // decryptor) and hand the client a SAME-ORIGIN master playlist URL. The
    // stream CDN binds its per-host token to the RESOLVING IP, so playlists
    // and segments are re-served through this function (mode=vod).
    if (mode === "native") {
      const tmdb = q.tmdb;
      const type: VsType = q.type === "tv" ? "tv" : "movie";
      const season = Number(q.season) || undefined;
      const episode = Number(q.episode) || undefined;
      if (!tmdb) {
        r.status(400).json({ error: "Missing tmdb", streams: null });
        return;
      }
      const urls = await resolveVsembed(
        String(tmdb),
        type,
        season,
        episode,
      ).catch(() => [] as string[]);
      if (!urls.length) {
        r.status(200).json({ streams: null });
        return;
      }
      // Absolute so a Cloudflare host can call this Vercel function and play
      // the playlist + rewritten children cross-origin (both set ACAO:*).
      const host = req.headers.host || "";
      const proto = (req.headers["x-forwarded-proto"] as string) || "https";
      r.status(200).json({
        streams: {
          playlistUrl: `${proto}://${host}/api/movies?mode=vod&url=${encodeURIComponent(urls[0])}`,
          servers: [],
          thumbnailsUrl: null,
          canPlayFHD: true,
        },
      });
      return;
    }

    // ---- VOD: same-origin proxy for the native stream playlists/segments ----
    // The CDN requires `?token=<IP-bound JWT>` on every file. fetchVod mints
    // and refreshes that token from THIS function's IP, then rewrites child
    // URLs so the whole chain stays same-origin.
    if (mode === "vod") {
      const target = q.url;
      if (!target || !/^https?:\/\//.test(target) || !isVodTarget(target)) {
        r.status(400).json({ error: "Missing or disallowed url" });
        return;
      }
      const host = req.headers.host || "";
      const proto = (req.headers["x-forwarded-proto"] as string) || "https";
      const out = await fetchVod(target, `${proto}://${host}`).catch(() => ({
        body: null,
        status: 502,
        type: "text/plain",
      }));
      if (!out.body) {
        r.status(out.status).end();
        return;
      }
      res.setHeader("Content-Type", out.type);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "no-store");
      if (typeof out.body === "string") {
        res.end(out.body);
      } else {
        const { Readable } = await import("stream");
        const nodeStream = Readable.fromWeb(out.body as never);
        nodeStream.on("error", () => res.end());
        nodeStream.pipe(res);
      }
      return;
    }

    // ---- STREAMS: raw HLS playlist info for native hls.js playback ----
    // The vixcloud iframe is frame-ancestors-locked to the upstream site, but
    // the HLS playlist/rendition/segment chain is CORS-open. Returning the raw
    // playlist URL lets the client play natively (no iframe, no CSP block).
    if (mode === "streams") {
      const id = q.id;
      if (!id) {
        r.status(400).json({ error: "Missing id", streams: null });
        return;
      }
      const debug: Record<string, unknown> = {};
      const info = await fetchSuStreamInfo(id, q.episode, debug);
      // vixcloud blocks Vercel IPs (403) — relay the fresh embed URL through
      // the Cloudflare Pages Function (non-blocked IP) to get the stream info.
      if (!info && debug.embedStatus === 403 && debug.embedUrl) {
        const relayed = await relayStreamsViaCloudflare(
          debug.embedUrl as string,
        );
        if (relayed) {
          r.status(200).json({ streams: relayed });
          return;
        }
      }
      if (!info) {
        r.status(200).json({ streams: null });
        return;
      }
      r.status(200).json({
        streams: {
          playlistUrl: info.playlistUrl,
          servers: info.servers,
          thumbnailsUrl: info.thumbnailsUrl,
          canPlayFHD: info.canPlayFHD,
        },
      });
      return;
    }

    // ---- TITLE: full detail (scws_id for movie / seasons for tv) ----
    // ?season=N loads that season's episodes into loadedSeason (the default
    // title page loads season 1). Used by the season selector in the UI.
    if (mode === "title") {
      const id = q.id;
      const slug = q.slug || "";
      if (!id) {
        r.status(400).json({ error: "Missing id", title: null });
        return;
      }
      const rawSuSeason = q.season;
      const seasonNum =
        rawSuSeason == null || String(rawSuSeason).trim() === ""
          ? Number.NaN
          : Number(rawSuSeason);
      const page = await fetchSuPage(
        Number.isInteger(seasonNum) && seasonNum >= 1
          ? suSeasonPath(id, slug, seasonNum)
          : suTitlePath(id, slug),
      );
      const t: SuTitle | undefined = page?.props?.title;
      if (!t) {
        r.status(200).json({ title: null });
        return;
      }
      const loadedSeason = page?.props?.loadedSeason;
      let trailers = await filterPlayableTrailers(
        (t.trailers || []).map((tr) => tr.youtube_id || tr.url),
      );
      if (trailers.length === 0) {
        // Upstream trailer ids are stale (private/deleted) — find a real
        // working trailer via YouTube search so the preview always plays.
        const found = await findYoutubeTrailerId(
          `${t.name} ${t.last_air_date?.slice(0, 4) ?? ""} official trailer`,
        );
        if (found) trailers = [found];
      }
      r.status(200).json({
        title: {
          ...normalizeTitle(t),
          plot: t.plot ?? null,
          runtime: t.runtime ?? null,
          releaseDate: t.release_date ?? null,
          scwsId: t.scws_id ?? null,
          quality: t.quality ?? null,
          tmdbId: t.tmdb_id ?? null,
          imdbId: t.imdb_id ?? null,
          genres: (t.genres || []).map((g) => ({ id: g.id, name: g.name })),
          actors: (t.main_actors || []).map((a) => a.name),
          directors: (t.main_directors || []).map((d) => d.name),
          trailers,
          seasons: (t.seasons || []).map((s) => ({
            id: s.id,
            number: s.number,
            name: s.name ?? null,
          })),
          loadedSeason: loadedSeason
            ? {
                id: loadedSeason.id,
                number: loadedSeason.number,
                episodes: (loadedSeason.episodes || []).map((e: any) => ({
                  id: e.id,
                  number: e.number,
                  name: e.name ?? null,
                  plot: e.plot ?? null,
                  duration: e.duration ?? null,
                  scwsId: e.scws_id,
                  quality: e.quality ?? null,
                })),
              }
            : null,
        },
      });
      return;
    }

    // ---- CATALOG / BROWSE / SEARCH (movie lists) ----
    const cacheKey = `${mode}|${q.slider || ""}|${q.genre || ""}|${q.q || ""}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      r.status(200).json(cached.data);
      return;
    }

    if (mode === "catalog") {
      const page = await fetchSuPage(`/${"en"}`);
      const props = page?.props || {};
      const sliders = (props.sliders || []).map((s: any) => ({
        name: s.name,
        label: s.label,
        titles: playableOnly(s.titles).map(normalizeTitle),
      }));
      const genres = (props.genres || [])
        .filter(
          (g: any) => g.type === "movie" || g.type === "tv" || g.type === "all",
        )
        .map((g: any) => ({ id: g.id, name: g.name, type: g.type }));
      const payload = { sliders, genres };
      cache.set(cacheKey, { data: payload, ts: Date.now() });
      r.status(200).json(payload);
      return;
    }

    if (mode === "browse") {
      const slider = (q.slider as string) || "trending";
      const page = Number(q.page) > 1 ? Number(q.page) : 1;
      // Genres are their own upstream route keyed by NAME; passing `?genre=`
      // to a slider route is silently ignored (it returns the unfiltered
      // slider). Resolve the genre id -> name from the catalog first.
      let path = `${suSliderPath(slider)}${page > 1 ? `?page=${page}` : ""}`;
      if (q.genre) {
        const home = await fetchSuPage(`/${"en"}`);
        const g = (home?.props?.genres || []).find(
          (x: any) => String(x.id) === String(q.genre),
        );
        if (g?.name) path = suGenrePath(g.name, page);
      }
      const pageData = await fetchSuPage(path);
      const titles = playableOnly(pageData?.props?.titles).map(normalizeTitle);
      const payload = {
        label: pageData?.props?.label ?? null,
        titles,
        count: titles.length,
        page,
      };
      cache.set(cacheKey, { data: payload, ts: Date.now() });
      r.status(200).json(payload);
      return;
    }

    if (mode === "search") {
      const query = (q.q as string) || "";
      if (!query.trim()) {
        r.status(200).json({ titles: [], count: 0 });
        return;
      }
      const page = await fetchSuPage(suSearchPath(query));
      const titles = playableOnly(page?.props?.titles).map(normalizeTitle);
      const payload = { titles, count: titles.length };
      cache.set(cacheKey, { data: payload, ts: Date.now() });
      r.status(200).json(payload);
      return;
    }

    r.status(400).json({ error: "Unknown mode", titles: [] });
  } catch (err) {
    console.error("[movies] error:", err);
    r.status(200).json({ error: "fetch failed", titles: [] });
  }
}

// SU_MOVIE_GENRES is re-exported for the client genre pills (kept for parity
// with the Cloudflare function which inlines it).
export { SU_MOVIE_GENRES };

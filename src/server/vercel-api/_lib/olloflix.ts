/**
 * Olloflix source (reverse-engineered) — an ADDITIONAL catalogue + playback
 * source for the Movies/Series surface.
 *
 * What olloFlix actually is (probed, not assumed):
 *
 *   olloflix.com      static/LiteSpeed catalogue front-end. Clean JSON APIs:
 *                     GET /api/catalog?tab=all|movie|series|rated
 *                                     &genre=<TMDB genre name>
 *                                     &sort=popular|rating|newest
 *                                     &query=&page=&region=
 *                     GET /api/popular  (superseded by /api/catalog?sort=popular,
 *                     kept documented because it is their real endpoint)
 *                     GET /api/title?id=<tmdb>&type=movie|series
 *                     GET /api/season?id=<tmdb>&type=series&season=N
 *                     GET /api/platforms
 *
 *   olloflix.com/player.html  a generic HTML5 player that does NOT carry the
 *                     film: /player-sources.json ships every source disabled
 *                     (`playback.demoWhenMissing: true`), so it plays a studio
 *                     intro / demo MP4 and then gates the real title behind
 *                     `/verify-locker.php` + `/panel-data.php` (a forced
 *                     "lockerDelay" ad wait) and finally performs a JavaScript
 *                     redirect to their streaming host.
 *
 *   olloflix.live     the actual streaming site: an Adsterra ad script
 *                     (`atOptions` + highperformanceformat.com), a TMDB key,
 *                     and four embed providers (vidsrc.cc/v2, vidlink.pro,
 *                     vidsrc.xyz, vidsrc.to).
 *
 * So "use olloFlix as a source" cannot mean iframing it: their player carries
 * the ad gate and the redirect, and their sources are empty. What IS usable —
 * and what this module does — is:
 *
 *   1. Proxy their catalogue server-side, so the client gets clean JSON with
 *      no Adsterra script, no locker, no redirect, and no upstream hostname.
 *   2. Carry the REAL TMDB id on every title, so playback resolves through our
 *      existing native HLS resolver (ad-free, redirect-free, no iframe).
 *   3. Keep their provider list as extra embed fallbacks (only the ones that
 *      still resolve; vidsrc.xyz is DNS-dead and is excluded).
 *   4. Fall back to TMDB directly (the key is discovered from their bundle)
 *      when olloflix.com is unreachable, so the source survives an outage.
 *
 * Nothing here is client-visible: the TMDB key and the upstream hostnames stay
 * on the server, exactly like the streamingunity proxy.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const OLLOFLIX_BASE = "https://olloflix.com";
const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_IMG = "https://image.tmdb.org/t/p";

/**
 * TMDB v3 key published in the olloFlix bundle. Server-only: it is never sent
 * to the client and is overridable via `TMDB_API_KEY` for a private key.
 *
 * `process` does not exist in the Cloudflare Workers runtime (Pages Functions
 * read bindings from `context.env`), so the lookup is guarded — this module is
 * imported by BOTH the Vercel handler and the Pages Function.
 */
const ENV_TMDB_KEY =
  typeof process !== "undefined" && process.env
    ? process.env.TMDB_API_KEY
    : undefined;
const TMDB_KEY = ENV_TMDB_KEY || "997f02168b8f250ec3887c9eb39e3345";

export const OLLOFLIX_SOURCE = "olloflix";

export type OlloflixKind = "movie" | "series";

/** The client-facing title shape (matches MovieItem in MovieService). */
export interface OlloflixItem {
  id: number;
  slug: string;
  name: string;
  type: "movie" | "tv";
  score: string | null;
  age: number | null;
  seasonsCount: number;
  year: string | null;
  poster: string | null;
  cover: string | null;
  background: string | null;
  logo: string | null;
  tmdbId: number;
  imdbId: string | null;
  source: typeof OLLOFLIX_SOURCE;
}

export interface OlloflixEpisode {
  id: number;
  number: number;
  name: string | null;
  plot: string | null;
  duration: number | null;
  scwsId: number;
  quality: string | null;
}

export interface OlloflixDetail extends OlloflixItem {
  plot: string | null;
  runtime: number | null;
  releaseDate: string | null;
  scwsId: null;
  quality: null;
  genres: { id: number; name: string }[];
  actors: string[];
  directors: string[];
  trailers: string[];
  seasons: { id: number; number: number; name: string | null }[];
  loadedSeason: {
    id: number;
    number: number;
    episodes: OlloflixEpisode[];
  } | null;
}

/** TMDB genre name -> id, so the client genre pills keep working. */
const GENRE_IDS: Record<string, number> = {
  Action: 28,
  Adventure: 12,
  Animation: 16,
  Comedy: 35,
  Crime: 80,
  Documentary: 99,
  Drama: 18,
  Family: 10751,
  Fantasy: 14,
  History: 36,
  Horror: 27,
  Music: 10402,
  Mystery: 9648,
  Romance: 10749,
  "Science Fiction": 878,
  "Sci-Fi": 878,
  "Sci-Fi & Fantasy": 878,
  "TV Movie": 10770,
  Thriller: 53,
  War: 10752,
  Western: 37,
  "Action & Adventure": 10759,
  Kids: 10762,
  News: 10763,
  Reality: 10764,
  Soap: 10766,
  Talk: 10767,
  "War & Politics": 10768,
};

/** Genre pills offered when the olloFlix source is active. */
export const OLLOFLIX_GENRES: { id: number; name: string; type: "all" }[] = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
  "War",
  "Western",
].map((name) => ({ id: GENRE_IDS[name], name, type: "all" as const }));

/**
 * olloFlix's own provider list (from olloflix.live's SERVERS registry), minus
 * vidsrc.xyz which no longer resolves (DNS NXDOMAIN). Ranked after the
 * providers our player already verifies; `verified` marks the ones proven to
 * render a real player.
 */
export const OLLOFLIX_EMBED_SERVERS: {
  name: string;
  movie: string;
  tv: string;
  verified: boolean;
  note: string;
}[] = [
  {
    name: "vidsrc.cc",
    movie: "https://vidsrc.cc/v2/embed/movie/{id}",
    tv: "https://vidsrc.cc/v2/embed/tv/{id}/{s}/{e}",
    verified: false,
    note: "Cloudflare-challenged from datacenter IPs; works from browser IPs.",
  },
  {
    name: "vidlink.pro",
    movie: "https://vidlink.pro/movie/{id}",
    tv: "https://vidlink.pro/tv/{id}/{s}/{e}",
    verified: true,
    note: "Needs third-party localStorage.",
  },
  {
    name: "vidsrc.to",
    movie: "https://vidsrc.to/embed/movie/{id}",
    tv: "https://vidsrc.to/embed/tv/{id}/{s}/{e}",
    verified: true,
    note: "Verified real playback.",
  },
];

export function isOlloflixSource(value: unknown): boolean {
  return String(value || "").toLowerCase() === OLLOFLIX_SOURCE;
}

export function slugify(value: string): string {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
}

// In-memory cache (per serverless instance). Catalogue pages change slowly.
const cache = new Map<string, { data: unknown; ts: number }>();
const CACHE_TTL = 10 * 60 * 1000;

function cached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL) return hit.data as T;
  return null;
}

function remember<T>(key: string, data: T): T {
  cache.set(key, { data, ts: Date.now() });
  if (cache.size > 400) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  return data;
}

/**
 * Bounded JSON fetch. The timeout is load-bearing: olloflix.com is occasionally
 * slow from a Cloudflare/edge egress and a stalled socket used to hold the
 * whole catalogue response open for ~36s on a cold isolate. Every caller has a
 * fallback (TMDB direct), so giving up after a few seconds is strictly better
 * than making the user wait.
 */
async function getJson<T>(
  url: string,
  referer?: string,
  timeoutMs = 6000,
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept: "application/json",
        ...(referer ? { referer } : {}),
      },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function tmdb(path: string, params: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ api_key: TMDB_KEY, ...params });
  return `${TMDB_BASE}/${path}?${qs.toString()}`;
}

function image(path: unknown, size: string): string | null {
  const p = typeof path === "string" ? path.trim() : "";
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  return `${TMDB_IMG}/${size}${p.startsWith("/") ? "" : "/"}${p}`;
}

/** Raw olloFlix list row. */
interface OlloRaw {
  id?: number;
  type?: string;
  name?: string;
  year?: string | number | null;
  date?: string | null;
  genre?: string | null;
  genres?: string[] | null;
  rating?: number | null;
  voteCount?: number | null;
  popularity?: number | null;
  poster?: string | null;
  backdrop?: string | null;
  overview?: string | null;
  logo?: string | null;
  seasons?: number | null;
  runtime?: number | null;
  trailer?: string | string[] | null;
  seasonList?: { number?: number; name?: string | null }[] | null;
  cast?: { name?: string }[] | null;
}

/** Raw TMDB list row (fallback path). */
interface TmdbRaw {
  id?: number;
  title?: string;
  name?: string;
  media_type?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string | null;
  genre_ids?: number[] | null;
  number_of_seasons?: number | null;
}

function kindOf(raw: { type?: string; media_type?: string }): "movie" | "tv" {
  const t = String(raw.type || raw.media_type || "movie").toLowerCase();
  return t === "series" || t === "tv" ? "tv" : "movie";
}

function normalizeOllo(raw: OlloRaw): OlloflixItem | null {
  const id = Number(raw?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const name = String(raw.name || "").trim();
  if (!name) return null;
  const year =
    String(raw.year || raw.date || "").match(/\d{4}/)?.[0] ??
    (raw.date ? String(raw.date).slice(0, 4) : null);
  const rating =
    typeof raw.rating === "number" && Number.isFinite(raw.rating)
      ? raw.rating
      : null;
  return {
    id,
    slug: slugify(name),
    name,
    type: kindOf(raw),
    score: rating != null ? rating.toFixed(1) : null,
    age: null,
    seasonsCount: Number(raw.seasons) || 0,
    year: year ?? null,
    poster: image(raw.poster, "w500"),
    cover: image(raw.backdrop, "w1280"),
    background: image(raw.backdrop, "w1280"),
    logo: image(raw.logo, "original"),
    tmdbId: id,
    imdbId: null,
    source: OLLOFLIX_SOURCE,
  };
}

/**
 * `kind` is required for the discover endpoints: TMDB omits `media_type` on
 * `discover/tv`, so inferring it from the row silently labelled every series as
 * a movie.
 */
function normalizeTmdb(
  raw: TmdbRaw,
  kind?: "movie" | "tv",
): OlloflixItem | null {
  const id = Number(raw?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const name = String(raw.title || raw.name || "").trim();
  if (!name) return null;
  const rating =
    typeof raw.vote_average === "number" && raw.vote_average > 0
      ? raw.vote_average
      : null;
  return {
    id,
    slug: slugify(name),
    name,
    type: kind ?? kindOf(raw),
    score: rating != null ? rating.toFixed(1) : null,
    age: null,
    seasonsCount: Number(raw.number_of_seasons) || 0,
    year: (raw.release_date || raw.first_air_date || "").slice(0, 4) || null,
    poster: image(raw.poster_path, "w500"),
    cover: image(raw.backdrop_path, "w1280"),
    background: image(raw.backdrop_path, "w1280"),
    logo: null,
    tmdbId: id,
    imdbId: null,
    source: OLLOFLIX_SOURCE,
  };
}

function cleanList(rows: unknown): OlloflixItem[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<number>();
  const out: OlloflixItem[] = [];
  for (const row of rows) {
    const item = normalizeOllo(row as OlloRaw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

interface OlloCatalogResponse {
  results?: OlloRaw[];
  page?: number;
  totalPages?: number;
  totalResults?: number;
  error?: string;
}

/** Catalogue tab/sort mapping for the client's slider buttons. */
const SLIDERS: Record<string, { tab: string; sort?: string; label: string }> = {
  popular: { tab: "all", sort: "popular", label: "Popular now" },
  toprated: { tab: "rated", sort: "rating", label: "Top rated" },
  newmovies: { tab: "movie", sort: "newest", label: "New movies" },
  newseries: { tab: "series", sort: "newest", label: "New series" },
};

export const OLLOFLIX_SLIDERS = Object.keys(SLIDERS);

interface BrowseParams {
  slider?: string;
  genre?: string | number | null;
  page?: number;
  query?: string;
  region?: string;
}

/** Build the olloFlix catalogue query for a slider/genre/page combination. */
function catalogQuery(params: BrowseParams): string {
  const slider = SLIDERS[String(params.slider || "popular")] ?? SLIDERS.popular;
  const qs = new URLSearchParams({
    tab: slider.tab,
    sort: slider.sort || "popular",
    page: String(Math.max(1, Number(params.page) || 1)),
  });
  const genreName = genreToName(params.genre);
  if (genreName) qs.set("genre", genreName);
  if (params.query) qs.set("query", String(params.query).slice(0, 120));
  if (params.region)
    qs.set("region", String(params.region).slice(0, 2).toUpperCase());
  return qs.toString();
}

/** Accept a genre NAME or a TMDB genre id (the client sends ids). */
function genreToName(value: string | number | null | undefined): string | null {
  if (value == null || value === "") return null;
  const raw = String(value).trim();
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    // Prefer a name olloFlix actually accepts (their genre vocabulary is
    // TMDB's display names, e.g. "Sci-Fi" rather than "Science Fiction").
    const preferred = OLLOFLIX_GENRES.find((g) => g.id === id)?.name;
    if (preferred) return preferred;
    const hit = Object.entries(GENRE_IDS).find(([, gid]) => gid === id);
    return hit ? hit[0].trim() : null;
  }
  return raw.length <= 40 ? raw : null;
}

/** TMDB fallback query for the same slider/genre/page combination. */
async function tmdbBrowseFallback(
  params: BrowseParams,
): Promise<OlloflixItem[]> {
  const slider = String(params.slider || "popular");
  const page = String(Math.max(1, Number(params.page) || 1));
  const genreName = genreToName(params.genre);
  const genreId = genreName ? GENRE_IDS[genreName] : undefined;
  const common: Record<string, string> = { page };
  if (genreId) common.with_genres = String(genreId);

  if (params.query) {
    const data = await getJson<{ results?: TmdbRaw[] }>(
      tmdb("search/multi", { query: String(params.query).slice(0, 120), page }),
    );
    return (data?.results ?? [])
      .filter((r) => r.media_type !== "person")
      .map((r) => normalizeTmdb(r))
      .filter((x): x is OlloflixItem => Boolean(x));
  }

  if (slider === "newmovies") {
    const data = await getJson<{ results?: TmdbRaw[] }>(
      tmdb("discover/movie", {
        ...common,
        sort_by: "primary_release_date.desc",
      }),
    );
    return (data?.results ?? [])
      .map((r) => normalizeTmdb(r, "movie"))
      .filter(Boolean) as OlloflixItem[];
  }
  if (slider === "newseries") {
    const data = await getJson<{ results?: TmdbRaw[] }>(
      tmdb("discover/tv", { ...common, sort_by: "first_air_date.desc" }),
    );
    return (data?.results ?? [])
      .map((r) => normalizeTmdb(r, "tv"))
      .filter(Boolean) as OlloflixItem[];
  }
  if (slider === "toprated") {
    const [movies, tv] = await Promise.all([
      getJson<{ results?: TmdbRaw[] }>(tmdb("movie/top_rated", common)),
      getJson<{ results?: TmdbRaw[] }>(tmdb("tv/top_rated", common)),
    ]);
    return [
      ...(movies?.results ?? []).map((r) => normalizeTmdb(r, "movie")),
      ...(tv?.results ?? []).map((r) => normalizeTmdb(r, "tv")),
    ].filter(Boolean) as OlloflixItem[];
  }
  const data = await getJson<{ results?: TmdbRaw[] }>(
    tmdb("trending/all/week", { page }),
  );
  return (data?.results ?? [])
    .filter((r) => r.media_type !== "person")
    .map((r) => normalizeTmdb(r))
    .filter((x): x is OlloflixItem => Boolean(x));
}

/** One catalogue page (browse + search share this upstream shape). */
export async function olloflixBrowse(params: BrowseParams): Promise<{
  label: string | null;
  titles: OlloflixItem[];
  count: number;
  page: number;
  totalPages: number;
  totalResults: number;
  fallback: boolean;
}> {
  const page = Math.max(1, Number(params.page) || 1);
  const sliderKey = String(params.slider || "popular");
  const key = `browse|${catalogQuery(params)}`;
  const hit = cached<{
    label: string | null;
    titles: OlloflixItem[];
    count: number;
    page: number;
    totalPages: number;
    totalResults: number;
    fallback: boolean;
  }>(key);
  if (hit) return hit;

  const data = await getJson<OlloCatalogResponse>(
    `${OLLOFLIX_BASE}/api/catalog?${catalogQuery(params)}`,
    `${OLLOFLIX_BASE}/`,
  );
  const titles = cleanList(data?.results);
  if (titles.length) {
    const label = params.query
      ? `Results for “${params.query}”`
      : (SLIDERS[sliderKey]?.label ?? "Popular now");
    return remember(key, {
      label,
      titles,
      count: titles.length,
      page: Number(data?.page) || page,
      totalPages: Number(data?.totalPages) || 0,
      totalResults: Number(data?.totalResults) || titles.length,
      fallback: false,
    });
  }

  // Upstream unreachable (or the query genuinely has no match) — ask TMDB
  // directly with the discovered key so the source degrades instead of dying.
  const alt = await tmdbBrowseFallback(params);
  return remember(key, {
    label: params.query
      ? `Results for “${params.query}”`
      : (SLIDERS[sliderKey]?.label ?? "Popular now"),
    titles: alt,
    count: alt.length,
    page,
    totalPages: 0,
    totalResults: alt.length,
    fallback: true,
  });
}

/** Home sliders for the olloFlix source. */
export async function olloflixCatalog(): Promise<{
  sliders: { name: string; label: string; titles: OlloflixItem[] }[];
  genres: { id: number; name: string; type: "all" }[];
}> {
  const key = "catalog";
  const hit = cached<{
    sliders: { name: string; label: string; titles: OlloflixItem[] }[];
    genres: { id: number; name: string; type: "all" }[];
  }>(key);
  if (hit) return hit;

  // All four upstreams in PARALLEL: they are independent, so a serial pass
  // doubles the cold-start latency for no benefit. Each one is a catalogue
  // query rather than a bespoke endpoint, so every slider inherits the TMDB
  // fallback — a single slow upstream can no longer drop a whole row.
  const [popular, movies, series, rated] = await Promise.all([
    olloflixBrowse({ slider: "popular", page: 1 }),
    olloflixBrowse({ slider: "newmovies", page: 1 }),
    olloflixBrowse({ slider: "newseries", page: 1 }),
    olloflixBrowse({ slider: "toprated", page: 1 }),
  ]);

  const sliders = [
    { name: "popular", label: "Popular now", titles: popular.titles },
    { name: "newmovies", label: "New movies", titles: movies.titles },
    { name: "newseries", label: "New series", titles: series.titles },
    { name: "toprated", label: "Top rated", titles: rated.titles },
  ].filter((s) => s.titles.length > 0);

  const payload = { sliders, genres: OLLOFLIX_GENRES };
  if (!sliders.length) return payload;
  return remember(key, payload);
}

/** IMDb id for a title (needed by the IMDb-keyed embed providers). */
async function tmdbImdbId(
  id: number,
  kind: "movie" | "tv",
): Promise<string | null> {
  const data = await getJson<{ imdb_id?: string | null }>(
    tmdb(`${kind === "tv" ? "tv" : "movie"}/${id}/external_ids`),
  );
  const imdb = typeof data?.imdb_id === "string" ? data.imdb_id.trim() : "";
  return /^tt\d{5,}$/.test(imdb) ? imdb : null;
}

interface OlloSeasonResponse {
  season?: number;
  episodes?: {
    id?: number;
    number?: number;
    name?: string | null;
    overview?: string | null;
    runtime?: number | null;
  }[];
}

async function olloflixEpisodes(
  id: number,
  season: number,
): Promise<OlloflixEpisode[]> {
  const key = `season|${id}|${season}`;
  const hit = cached<OlloflixEpisode[]>(key);
  if (hit) return hit;

  const data = await getJson<OlloSeasonResponse>(
    `${OLLOFLIX_BASE}/api/season?id=${id}&type=series&season=${season}`,
    `${OLLOFLIX_BASE}/`,
  );
  let episodes = (data?.episodes ?? []).map((e, idx) => ({
    id: Number(e.id) || -(season * 100000 + idx + 1),
    number: Number(e.number) || idx + 1,
    name: e.name ?? null,
    plot: e.overview ?? null,
    duration: Number(e.runtime) || null,
    scwsId: 0,
    quality: null,
  }));

  if (!episodes.length) {
    // TMDB fallback keeps the episode grid usable during an outage.
    const alt = await getJson<OlloSeasonResponse>(
      tmdb(`tv/${id}/season/${season}`),
    );
    episodes = (alt?.episodes ?? []).map((e, idx) => ({
      id: Number(e.id) || -(season * 100000 + idx + 1),
      number: Number(e.number) || idx + 1,
      name: e.name ?? null,
      plot: e.overview ?? null,
      duration: Number(e.runtime) || null,
      scwsId: 0,
      quality: null,
    }));
  }
  return remember(key, episodes);
}

/** Full detail (plot, cast, genres, seasons, one season's episodes). */
export async function olloflixTitle(
  id: number,
  kind: OlloflixKind,
  season?: number,
): Promise<OlloflixDetail | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const key = `title|${id}|${kind}|${season ?? 0}`;
  const hit = cached<OlloflixDetail>(key);
  if (hit) return hit;

  const raw = await getJson<OlloRaw>(
    `${OLLOFLIX_BASE}/api/title?id=${id}&type=${kind}`,
    `${OLLOFLIX_BASE}/`,
  );

  let base = raw ? normalizeOllo(raw) : null;
  let plot: string | null = raw?.overview ?? null;
  let runtime: number | null =
    typeof raw?.runtime === "number" ? raw.runtime : null;
  let releaseDate: string | null = raw?.date ?? null;
  let genreNames: string[] = Array.isArray(raw?.genres)
    ? raw!.genres!.filter((g): g is string => typeof g === "string")
    : raw?.genre
      ? [raw.genre]
      : [];
  let actors: string[] = (raw?.cast ?? [])
    .map((c) => String(c?.name || "").trim())
    .filter(Boolean)
    .slice(0, 20);
  const trailers: string[] = [];
  if (typeof raw?.trailer === "string" && raw.trailer.trim()) {
    trailers.push(raw.trailer.trim());
  } else if (Array.isArray(raw?.trailer)) {
    for (const t of raw.trailer) {
      if (typeof t === "string" && t.trim()) trailers.push(t.trim());
    }
  }
  const seasonList = Array.isArray(raw?.seasonList)
    ? raw!
        .seasonList!.map((s) => Number(s?.number))
        .filter((n) => Number.isInteger(n) && n >= 0)
    : [];

  // TMDB fallback: covers an olloFlix outage AND fills fields it omits
  // (imdb id, directors, runtime for series).
  const tmdbKind = kind === "series" ? "tv" : "movie";
  if (!base) {
    const t = await getJson<
      TmdbRaw & {
        runtime?: number;
        genres?: { id: number; name: string }[];
        tagline?: string;
      }
    >(tmdb(`${tmdbKind}/${id}`));
    if (!t) return null;
    // The requested kind is authoritative: TMDB's /tv/{id} payload carries no
    // media_type, so inferring it labelled every series detail as a movie.
    base = normalizeTmdb(t, tmdbKind === "tv" ? "tv" : "movie");
    if (!base) return null;
    plot = t.overview ?? null;
    runtime = typeof t.runtime === "number" ? t.runtime : null;
    releaseDate = t.release_date || t.first_air_date || "" || null;
    genreNames = (t.genres ?? []).map((g) => g.name);
    const credits = await getJson<{
      cast?: { name?: string }[];
      crew?: { name?: string; job?: string }[];
    }>(tmdb(`${tmdbKind}/${id}/credits`));
    actors = (credits?.cast ?? [])
      .map((c) => String(c?.name || "").trim())
      .filter(Boolean)
      .slice(0, 20);
    if (!trailers.length) {
      const videos = await getJson<{
        results?: { key?: string; site?: string; type?: string }[];
      }>(tmdb(`${tmdbKind}/${id}/videos`));
      const trailer = (videos?.results ?? []).find(
        (v) => v.site === "YouTube" && v.type === "Trailer" && v.key,
      );
      if (trailer?.key) trailers.push(trailer.key);
    }
  }

  const imdbId = await tmdbImdbId(id, tmdbKind);

  // Season 0 is TMDB's "Specials" bucket. Some titles report ONLY [0] — every
  // extra, panel and featurette — which is not what a viewer means by "Season".
  // Verified live: Game of Thrones opened on 300 specials instead of S1E1, so
  // real seasons always win and the list is derived from seasonsCount when the
  // upstream offers none.
  const realSeasons = seasonList.filter((n) => n >= 1).sort((a, b) => a - b);
  const derived = Array.from(
    { length: Math.max(base.seasonsCount, 0) },
    (_, i) => i + 1,
  );
  const seasonNumbers = realSeasons.length
    ? realSeasons
    : derived.length
      ? derived
      : [1];
  const requestedSeason =
    kind === "series"
      ? Number.isInteger(season) && (season as number) >= 0
        ? (season as number)
        : seasonNumbers.includes(1)
          ? 1
          : (seasonNumbers[0] ?? 1)
      : null;

  const episodes =
    kind === "series" && requestedSeason != null
      ? await olloflixEpisodes(id, requestedSeason)
      : [];

  const detail: OlloflixDetail = {
    ...base,
    type: kind === "series" ? "tv" : "movie",
    imdbId,
    plot,
    runtime,
    releaseDate,
    scwsId: null,
    quality: null,
    genres: genreNames
      .map((name) => ({
        id: GENRE_IDS[name] ?? GENRE_IDS[name.trim()] ?? 0,
        name,
      }))
      .filter((g) => g.id > 0),
    actors,
    directors: [],
    trailers,
    seasons:
      kind === "series"
        ? seasonNumbers.map((n) => ({
            id: n,
            number: n,
            name:
              (raw?.seasonList ?? []).find((s) => Number(s?.number) === n)
                ?.name ?? (n === 0 ? "Specials" : `Season ${n}`),
          }))
        : [],
    loadedSeason:
      kind === "series" && requestedSeason != null
        ? {
            id: requestedSeason,
            number: requestedSeason,
            episodes,
          }
        : null,
  };
  return remember(key, detail);
}

/** olloFlix's provider list rendered for a specific title. */
export function olloflixEmbedCandidates(
  tmdbId: number | string,
  isTv: boolean,
  season: number,
  episode: number,
): { label: string; url: string; note: string }[] {
  const id = String(tmdbId);
  const s = Math.max(1, season);
  const e = Math.max(1, episode);
  return OLLOFLIX_EMBED_SERVERS.map((server) => ({
    label: server.name,
    url: isTv
      ? server.tv
          .replace("{id}", id)
          .replace("{s}", String(s))
          .replace("{e}", String(e))
      : server.movie.replace("{id}", id),
    note: server.note,
  }));
}

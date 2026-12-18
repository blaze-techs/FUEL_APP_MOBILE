/**
 * olloFlix source — contract + ad/redirect removal guards.
 *
 * The olloFlix surface is only safe to use as a source because we bypass their
 * player entirely: their `/player.html` plays a studio intro, gates the real
 * title behind an ad-locker (forced delay + proof verification) and then
 * redirects to their streaming host, which is ad-funded. We instead read their
 * CATALOGUE JSON server-side and resolve playback natively from the TMDB id.
 *
 * These tests pin that: the routes exist, the catalogue shape is right, and no
 * ad/redirect machinery can leak into the client.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${entry}`;
    const stat = statSync(join(ROOT, rel));
    if (stat.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(rel);
  }
  return out;
}

const lib = read("src/server/vercel-api/_lib/olloflix.ts");
const vercelHandler = read("src/server/vercel-api/movies.ts");
const cfHandler = read("functions/api/movies.ts");
const service = read("src/react-app/services/MovieService.ts");
const embed = read("src/react-app/components/MoviesEmbed.tsx");

describe("olloflix source — server contract", () => {
  it("exposes the reverse-engineered catalogue entry points", () => {
    for (const fn of ["olloflixCatalog", "olloflixBrowse", "olloflixTitle"]) {
      expect(lib).toContain(`export async function ${fn}`);
    }
    expect(lib).toContain("export function isOlloflixSource");
    // Their real endpoints (probed live) — not invented paths.
    expect(lib).toContain("/api/catalog?");
    expect(lib).toContain("/api/popular");
    expect(lib).toContain("/api/title?id=");
    expect(lib).toContain("/api/season?id=");
  });

  it("maps TMDB ids so playback resolves natively (no olloFlix player)", () => {
    // The whole point: every item carries a real TMDB id, which is what the
    // native HLS resolver keys on.
    expect(lib).toMatch(/tmdbId:\s*id/);
    expect(lib).toContain("imdbId");
    // Their ad-locker / redirect machinery must not be reachable from here.
    expect(lib).not.toContain("location.replace");
    expect(lib).not.toContain("document.");
  });

  it("keeps their provider registry but drops the dead one", () => {
    expect(lib).toContain("vidsrc.cc");
    expect(lib).toContain("vidlink.pro");
    expect(lib).toContain("vidsrc.to");
    // vidsrc.xyz is DNS-dead (NXDOMAIN) — never ship a dead candidate.
    expect(lib).not.toContain('"https://vidsrc.xyz');
  });

  it("falls back to TMDB directly when their API is unreachable", () => {
    expect(lib).toContain("api.themoviedb.org/3");
    expect(lib).toContain("search/multi");
    expect(lib).toContain("discover/movie");
    // `process` is absent in the Workers runtime — the key lookup must be
    // guarded or the Cloudflare function throws at module load.
    expect(lib).toContain('typeof process !== "undefined"');
  });
});

describe("olloflix source — both handlers route it", () => {
  it("Vercel handler imports the shared lib and branches on the source", () => {
    expect(vercelHandler).toContain("./_lib/olloflix.js");
    expect(vercelHandler).toContain("isOlloflixSource(q.source)");
    for (const mode of ["catalog", "browse", "search", "title"]) {
      expect(vercelHandler).toContain(`mode === "${mode}"`);
    }
    expect(vercelHandler).toContain("olloflixCatalog()");
    expect(vercelHandler).toContain("olloflixBrowse(");
    expect(vercelHandler).toContain("olloflixTitle(");
  });

  it("Cloudflare twin uses the SAME module (no duplicated drift)", () => {
    expect(cfHandler).toContain("../../src/server/vercel-api/_lib/olloflix.js");
    expect(cfHandler).toContain("isOlloflixSource(url.searchParams.get");
    expect(cfHandler).toContain("olloflixCatalog()");
    expect(cfHandler).toContain("olloflixBrowse(");
    expect(cfHandler).toContain("olloflixTitle(");
  });
});

describe("olloflix source — client wiring", () => {
  it("passes the source on every catalogue call", () => {
    expect(service).toContain('export type MovieSource = "su" | "olloflix"');
    expect(service).toContain("&source=olloflix");
    // catalogue / browse / search / title all take a source argument
    expect(service).toMatch(/fetchMovieCatalog\(\s*source: MovieSource/);
    expect(service).toMatch(/source: MovieSource = "su"/);
    expect(service).toContain("sourceParam(source)");
  });

  it("never substitutes the streamingunity snapshots for olloFlix ids", () => {
    // Ids are source-scoped: a seed lookup would resolve the WRONG title.
    expect(service).toContain(
      'if (source === "olloflix") return { sliders: [], genres: [] }',
    );
    expect(service).toContain('if (source === "olloflix") {');
  });

  it("exposes a source switcher and echoes it to detail/play", () => {
    expect(embed).toContain("SOURCE_LABELS");
    expect(embed).toContain("OlloFlix");
    expect(embed).toContain("changeSource");
    expect(embed).toContain("catalogSource");
    // detail fetches must carry the source, or the wrong catalogue answers
    expect(embed).toContain("catalogSource,");
    // source-specific slider vocabularies
    expect(embed).toContain("SOURCE_SLIDERS");
    expect(embed).toContain("newmovies");
  });
});

describe("ads / redirects / ad-locker removed from the client", () => {
  const clientFiles = walk("src/react-app");

  it("no olloFlix streaming host, ad network or locker endpoint in the client", () => {
    // Word-boundary patterns: `atOptions` must not match `NumberFormatOptions`.
    const forbidden = [
      /olloflix\.live/,
      /highperformanceformat/,
      /\batOptions\b/,
      /verify-locker/,
      /panel-data\.php/,
    ];
    const hits: string[] = [];
    for (const file of clientFiles) {
      const text = read(file);
      for (const needle of forbidden) {
        if (needle.test(text)) hits.push(`${relative(ROOT, file)}: ${needle}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("never ships the TMDB key to the browser", () => {
    const hits: string[] = [];
    for (const file of clientFiles) {
      if (read(file).includes("997f02168b8f250ec3887c9eb39e3345")) {
        hits.push(relative(ROOT, file));
      }
    }
    expect(hits).toEqual([]);
  });

  it("the olloFlix player page is never embedded", () => {
    // Their player carries the ad gate + the redirect; playback must go through
    // the native resolver instead.
    for (const file of clientFiles) {
      expect(read(file)).not.toContain("player.html?type=");
    }
  });
});

describe("olloflix source — kind (movie vs series) contract", () => {
  it("sends the kind the catalogue already knows on the detail request", () => {
    // TMDB ids are per-kind: looking a series id up as a movie resolves
    // nothing, which is exactly what made the detail modal render an empty
    // series (no seasons, no episodes) in production.
    expect(service).toContain('&type=${type === "tv" ? "tv" : "movie"}');
    // Every Movies call site passes the item's own type.
    const calls = embed.match(/fetchMovieDetail\([\s\S]{0,220}?\)/g) ?? [];
    const withType = calls.filter((c) => /(item|selected)\.type/.test(c));
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(withType.length).toBe(calls.length);
  });

  it("retries the other kind when the caller did not supply one", () => {
    for (const handler of [vercelHandler, cfHandler]) {
      expect(handler).toMatch(/if \(!title && !rawType\)/);
      expect(handler).toMatch(/kind === "series" \? "movie" : "series"/);
    }
  });

  it("labels fallback rows with the requested kind, never a guess", () => {
    // `discover/tv` rows carry no media_type, so inferring it labelled every
    // series as a MOVIE.
    expect(lib).toMatch(/normalizeTmdb\(r, "tv"\)/);
    expect(lib).toMatch(/normalizeTmdb\(r, "movie"\)/);
    expect(lib).toMatch(
      /normalizeTmdb\(t, tmdbKind === "tv" \? "tv" : "movie"\)/,
    );
    expect(lib).toContain('type: kind === "series" ? "tv" : "movie"');
    // A bare `.map(normalizeTmdb)` would pass the array INDEX as the kind.
    expect(lib).not.toMatch(/\.map\(normalizeTmdb\)/);
  });

  it("never opens a series on the Specials bucket", () => {
    // Some titles report seasonList [0] only (every extra/panel), which opened
    // Game of Thrones on 300 specials instead of S1E1.
    expect(lib).toMatch(/seasonList\.filter\(\(n\) => n >= 1\)/);
    expect(lib).toContain("base.seasonsCount");
    expect(lib).toMatch(/seasonNumbers\.includes\(1\)/);
    // An unknown series still gets a usable season.
    expect(lib).toMatch(/:\s*derived\.length\s*\?\s*derived\s*:\s*\[1\]/);
  });

  it("treats an ABSENT season as absent, not as Specials", () => {
    // `Number(null) === 0` made the Cloudflare twin read a missing ?season= as
    // "season 0" (TMDB Specials), so the same title opened on 300 extras there
    // and on 10 real episodes on Vercel.
    expect(cfHandler).toContain("rawSeason.trim()");
    expect(cfHandler).toMatch(/Number\.NaN/);
    expect(vercelHandler).toContain("String(rawSeason).trim()");
    expect(cfHandler).not.toMatch(
      /Number\(url\.searchParams\.get\("season"\)\)/,
    );
  });

  it("cannot stall the catalogue on a slow upstream", () => {
    // Measured live: a cold Cloudflare isolate took 36.5s because a stalled
    // socket had no timeout. Every upstream fetch is bounded and the four
    // catalogue rows are fetched in parallel.
    expect(lib).toContain("AbortSignal.timeout");
    expect(lib).toMatch(
      /const \[popular, movies, series, rated\] = await Promise\.all/,
    );
  });
});

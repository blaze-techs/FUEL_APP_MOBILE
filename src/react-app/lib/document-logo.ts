/**
 * The business logo as documents need it: without the plain box behind it,
 * without empty edges, and never stretched. Every PDF, receipt and print
 * takes it from here, so it looks the same on all of them.
 */
import type { jsPDF } from "jspdf";
import { secondAddress } from "@/react-app/lib/stored-picture";

export interface DocumentLogo {
  url: string;
  width: number;
  height: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Enough for 5 cm on paper at 300 dots an inch. */
const SIDE = 640;
const MOST_KEPT = 6;

/** The biggest size that fits in the space without stretching. */
export function fitInside(
  width: number,
  height: number,
  maxW: number,
  maxH: number,
): { w: number; h: number } {
  if (!(width > 0) || !(height > 0)) return { w: 0, h: 0 };
  const scale = Math.min(maxW / width, maxH / height);
  return { w: width * scale, h: height * scale };
}

/**
 * Makes the plain background of a logo see-through and says where the logo
 * itself is. Changes the pixels. Returns null, with the pixels as they were,
 * when there is no plain background, or when the logo is so pale that it
 * would not show on white paper without it.
 */
export function clearBackground(
  px: Uint8ClampedArray,
  w: number,
  h: number,
): Box | null {
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  const seen = border.filter((i) => px[i * 4 + 3] > 200);
  const boxOf = (): Box | null => {
    let x0 = w,
      y0 = h,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (px[(y * w + x) * 4 + 3] > 24) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  };
  // It is see-through already: only the empty edges go.
  if (seen.length < border.length * 0.5) return boxOf();

  const middle = (k: number) => {
    const v = seen.map((i) => px[i * 4 + k]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const back = [middle(0), middle(1), middle(2)];
  const far = (i: number) =>
    Math.max(
      Math.abs(px[i * 4] - back[0]),
      Math.abs(px[i * 4 + 1] - back[1]),
      Math.abs(px[i * 4 + 2] - back[2]),
    );
  const spread = seen.map(far).sort((a, b) => a - b);
  // A photo or a pattern up to the edge has no single colour to take out.
  if (spread[Math.floor(spread.length * 0.7)] > 20) return null;
  const near = Math.min(
    34,
    Math.max(12, spread[Math.floor(spread.length * 0.7)] + 10),
  );

  const before = px.slice();
  const gone = new Uint8Array(w * h);
  const flood = (start: number[]) => {
    const todo = start.filter((i) => !gone[i] && far(i) <= near);
    for (const i of todo) gone[i] = 1;
    const took = [...todo];
    while (todo.length) {
      const i = todo.pop()!;
      const x = i % w;
      for (const n of [
        x > 0 ? i - 1 : -1,
        x < w - 1 ? i + 1 : -1,
        i - w,
        i + w,
      ])
        if (n >= 0 && n < w * h && !gone[n] && far(n) <= near) {
          gone[n] = 1;
          todo.push(n);
          took.push(n);
        }
    }
    return took;
  };
  flood(border);
  // Inside letters too. White can stay: the paper is white.
  if (Math.min(...back) < 246)
    for (let i = 0; i < w * h; i++)
      if (!gone[i] && far(i) <= near) {
        const area = flood([i]);
        // A few dots of that colour belong to the drawing.
        if (area.length < 14) for (const a of area) gone[a] = 2;
      }

  // The edge is a mix of both colours: take the background's share out.
  for (let i = 0; i < w * h; i++) {
    if (gone[i] === 1) {
      px[i * 4 + 3] = 0;
      continue;
    }
    const x = i % w;
    const y = (i - x) / w;
    let edge = false;
    let most = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (gone[n] === 1) edge = true;
        else {
          const d = Math.max(
            Math.abs(before[n * 4] - back[0]),
            Math.abs(before[n * 4 + 1] - back[1]),
            Math.abs(before[n * 4 + 2] - back[2]),
          );
          if (d > most) most = d;
        }
      }
    if (!edge || !most) continue;
    const share = Math.min(
      1,
      Math.max(
        Math.abs(before[i * 4] - back[0]),
        Math.abs(before[i * 4 + 1] - back[1]),
        Math.abs(before[i * 4 + 2] - back[2]),
      ) / most,
    );
    if (share >= 0.95) continue;
    for (let k = 0; k < 3; k++)
      px[i * 4 + k] =
        (before[i * 4 + k] - back[k] * (1 - share)) / Math.max(share, 0.05);
    px[i * 4 + 3] = Math.round(255 * share);
  }

  let kept = 0;
  let ink = 0;
  for (let i = 0; i < w * h; i++)
    if (px[i * 4 + 3] > 128) {
      kept++;
      if (Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) < 205) ink++;
    }
  if (kept < w * h * 0.005 || ink < kept * 0.12) {
    px.set(before);
    return null;
  }
  return boxOf();
}

const load = (src: string) =>
  new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    const slow = setTimeout(() => done(null), 12_000);
    const end = (v: HTMLImageElement | null) => {
      clearTimeout(slow);
      done(v);
    };
    img.crossOrigin = "anonymous";
    img.onload = () => end(img);
    img.onerror = () => end(null);
    img.src = src;
  });

async function prepare(src: string): Promise<DocumentLogo | null> {
  const canvas = document.createElement("canvas");
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d", { willReadFrequently: true });
  } catch {
    /* no drawing here */
  }
  if (!ctx)
    return src.startsWith("data:") ? { url: src, width: 0, height: 0 } : null;
  const second = async () => {
    const at = await secondAddress(src);
    return at ? load(at) : null;
  };
  const img = (await load(src)) ?? (await second());
  if (!img) return null;
  const size = fitInside(
    img.naturalWidth || 300,
    img.naturalHeight || 300,
    SIDE,
    SIDE,
  );
  // A small logo is not blown up. A drawing in lines has no size of its own.
  const lines = /^data:image\/svg|\.svg(\?|$)/i.test(src);
  const w = Math.max(
    1,
    Math.round(lines ? size.w : Math.min(size.w, img.naturalWidth)),
  );
  const h = Math.max(
    1,
    Math.round(lines ? size.h : Math.min(size.h, img.naturalHeight)),
  );
  canvas.width = w;
  canvas.height = h;
  ctx.drawImage(img, 0, 0, w, h);
  let data: ImageData;
  try {
    data = ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }
  const box = clearBackground(data.data, w, h) ?? { x: 0, y: 0, w, h };
  ctx.putImageData(data, 0, 0);
  const out = document.createElement("canvas");
  out.width = box.w;
  out.height = box.h;
  out
    .getContext("2d")!
    .drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return { url: out.toDataURL("image/png"), width: box.w, height: box.h };
}

const kept = new Map<string, Promise<DocumentLogo | null>>();
const ready = new Map<string, DocumentLogo>();

/** The logo ready for paper, or null when it cannot be opened. */
export function documentLogo(
  src: string | null | undefined,
): Promise<DocumentLogo | null> {
  const key = typeof src === "string" ? src.trim() : "";
  if (!key) return Promise.resolve(null);
  const had = kept.get(key);
  if (had) return had;
  const job = prepare(key).catch(() => null);
  kept.set(key, job);
  while (kept.size > MOST_KEPT) {
    const first = kept.keys().next().value as string;
    kept.delete(first);
    ready.delete(first);
  }
  void job.then((l) => {
    // Without a connection it is worth another try later.
    if (!l) kept.delete(key);
    else ready.set(key, l);
  });
  return job;
}

let station = "";
/** The logo of the open station, for documents that are not given one. */
export function setStationLogo(src: string | null | undefined): void {
  station = typeof src === "string" ? src.trim() : "";
  if (station && typeof window !== "undefined")
    // Printing may not wait for a picture, so it is prepared ahead.
    setTimeout(() => void documentLogo(station), 1500);
}
export const stationLogo = () => station;

/** The logo for a print, at once. Empty while it is not prepared. */
export function logoHtml(src = station, maxW = 150, maxH = 64): string {
  const l = ready.get(src.trim());
  if (!l?.width) return "";
  const { w, h } = fitInside(l.width, l.height, maxW, maxH);
  return `<img src="${l.url}" alt="Logo" style="width:${Math.round(w)}px;height:${Math.round(h)}px">`;
}

/**
 * Puts the logo inside a space of the page, in millimetres, without
 * stretching it. Returns the height it took, nothing when there is none.
 */
export async function placeLogo(
  doc: jsPDF,
  src: string | undefined,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
  align: "left" | "center" | "right" = "left",
): Promise<number> {
  const logo = await documentLogo(src);
  if (!logo) return 0;
  try {
    const { width, height } = logo.width
      ? logo
      : doc.getImageProperties(logo.url);
    const { w, h } = fitInside(width, height, maxW, maxH);
    const left =
      align === "right"
        ? x + maxW - w
        : align === "center"
          ? x + (maxW - w) / 2
          : x;
    doc.addImage(logo.url, "PNG", left, y, w, h, undefined, "FAST");
    return h;
  } catch {
    // A logo that cannot be read must not stop the document.
    return 0;
  }
}

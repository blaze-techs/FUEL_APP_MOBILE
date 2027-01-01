/** Shared OCR service. Gemini vision is the primary reader; on-device Tesseract is the deterministic fallback. */
import { getAccessToken } from "@/react-app/lib/auth-token";
import { loadPdfDocument } from "@/react-app/lib/pdf-loader";
import {
  geminiOcrDocument,
  geminiExtractFuelSales,
  fuelGeminiResultToSalesText,
} from "@/react-app/lib/gemini-vision-ocr";

const TESS_ASSETS = "/tessdata";
export interface OcrProgress {
  progress: number;
  stage: "loading-engine" | "rendering" | "recognizing";
}
interface OcrWorker {
  recognize: (
    image: Blob | HTMLCanvasElement,
    options?: Record<string, unknown>,
  ) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<void>;
}
let workerPromise: Promise<OcrWorker> | null = null;
let progressSink: ((p: number) => void) | undefined;

async function getOcrWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      return (await createWorker("eng", 1, {
        workerPath: `${TESS_ASSETS}/worker.min.js`,
        corePath: TESS_ASSETS,
        langPath: TESS_ASSETS,
        gzip: true,
        cacheMethod: "write",
        logger: (m: { status?: string; progress?: number }) => {
          if (
            m?.status === "recognizing text" &&
            typeof m.progress === "number"
          )
            progressSink?.(m.progress);
        },
        errorHandler: () => {},
      })) as unknown as OcrWorker;
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

export async function renderPdfPagesForOcr(
  file: File | Blob,
  maxPages = 2,
  scale = 2.5,
  password?: string,
): Promise<HTMLCanvasElement[]> {
  const pdf = await loadPdfDocument(
    new Uint8Array(await file.arrayBuffer()),
    password,
  );
  const pages: HTMLCanvasElement[] = [];
  const count = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= count; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    pages.push(canvas);
    page.cleanup?.();
  }
  return pages;
}

/** Keep the uploaded photo's native pixel dimensions for handwriting OCR. */
function fitForOcr(source: HTMLCanvasElement): HTMLCanvasElement {
  return source;
}

/** Decode an image at its own resolution. Never resamples. */
async function decodeToCanvas(
  image: Blob | HTMLCanvasElement,
): Promise<HTMLCanvasElement | null> {
  if (typeof document === "undefined") return null;
  if (image instanceof HTMLCanvasElement) return image;
  const draw = (source: CanvasImageSource, w: number, h: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  };
  try {
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(image, {
        imageOrientation: "from-image",
      }).catch(() => createImageBitmap(image));
      const canvas = draw(bitmap, bitmap.width, bitmap.height);
      bitmap.close?.();
      if (canvas) return canvas;
    }
  } catch {
    /* fallback below */
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(image);
    const img = new Image();
    img.onload = () => {
      try {
        resolve(draw(img, img.naturalWidth, img.naturalHeight));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function countDigits(text: string): number {
  return (text.match(/\d/g) || []).length;
}

/**
 * Percentile range of the luminance histogram, used to stretch a photo's
 * contrast onto the full 0..255 band.
 *
 * A fixed gain cannot work for every photo: paper under a warm bulb sits around
 * 170-200 and ballpoint ink around 50-80, so a pivot at 128 with a fixed gain
 * clips the light end and thins the strokes. Tesseract's own guidance is to
 * normalise contrast per image, which this computes from the image itself.
 *
 * Returns null when the image is already flat (a blank page, or a scan with no
 * ink): stretching noise there would manufacture strokes that are not there.
 */
export function contrastStretchRange(
  histogram: ArrayLike<number>,
  totalPixels: number,
  lowPercentile = 0.02,
  highPercentile = 0.98,
): { lo: number; hi: number } | null {
  if (totalPixels <= 0) return null;
  let lo = -1;
  let hi = -1;
  let seen = 0;
  const lowTarget = totalPixels * lowPercentile;
  const highTarget = totalPixels * highPercentile;
  for (let value = 0; value < 256; value++) {
    seen += histogram[value] || 0;
    if (lo < 0 && seen >= lowTarget) lo = value;
    if (seen >= highTarget) {
      hi = value;
      break;
    }
  }
  if (lo < 0 || hi < 0) return null;
  // Under ~40 levels of spread the page carries no real ink/paper separation.
  if (hi - lo < 40) return null;
  return { lo, hi };
}

function enhanceHandwritingCanvas(
  source: HTMLCanvasElement,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const srcCtx = source.getContext("2d", { willReadFrequently: true });
  const dstCtx = canvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx || !dstCtx) return source;
  const image = srcCtx.getImageData(0, 0, source.width, source.height);
  const data = image.data;

  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    histogram[Math.max(0, Math.min(255, Math.round(gray)))] += 1;
  }
  const range = contrastStretchRange(histogram, source.width * source.height);

  const lut = new Uint8ClampedArray(256);
  if (range) {
    const span = range.hi - range.lo;
    for (let value = 0; value < 256; value++) {
      lut[value] = ((value - range.lo) * 255) / span;
    }
  } else {
    // Flat image: keep the previous gentle fixed gain rather than amplify noise.
    for (let value = 0; value < 256; value++) {
      lut[value] = Math.max(0, Math.min(255, (value - 128) * 1.75 + 128));
    }
  }

  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const normalised = lut[Math.max(0, Math.min(255, Math.round(gray)))];
    data[i] = normalised;
    data[i + 1] = normalised;
    data[i + 2] = normalised;
    data[i + 3] = 255;
  }
  dstCtx.putImageData(image, 0, 0);
  return canvas;
}
function makeNumericCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const srcCtx = source.getContext("2d", { willReadFrequently: true });
  const dstCtx = canvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx || !dstCtx) return source;
  const image = srcCtx.getImageData(0, 0, source.width, source.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const v = gray < 190 ? 25 : 255;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  dstCtx.putImageData(image, 0, 0);
  return canvas;
}
async function recognizePass(
  worker: OcrWorker,
  target: Blob | HTMLCanvasElement,
  psm: string,
  numeric = false,
): Promise<string> {
  const options: Record<string, unknown> = {
    tessedit_pageseg_mode: psm,
    preserve_interword_spaces: "1",
  };
  if (numeric) {
    options.tessedit_char_whitelist = "0123456789.,:-=()";
    options.classify_bln_numeric_mode = "1";
  }
  return (await worker.recognize(target, options)).data.text || "";
}

/** Reads a picture on this device, without asking the AI reader. */
export async function localOcrImage(
  image: Blob | HTMLCanvasElement,
  onProgress?: (p: OcrProgress) => void,
): Promise<string> {
  // Progress must never move backwards: several passes each report 0..1, and a
  // bar that restarts looks like the scan is looping.
  let reported = 0;
  progressSink = (p) => {
    const overall = Math.max(reported, Math.min(1, p));
    if (overall === reported) return;
    reported = overall;
    onProgress?.({ progress: overall, stage: "recognizing" });
  };
  try {
    const worker = await getOcrWorker();
    const decoded = await decodeToCanvas(image);
    if (!decoded) return "";
    const prepared = enhanceHandwritingCanvas(fitForOcr(decoded));

    // A sales sheet is one block of text, so "6" (uniform block) is the correct
    // segmentation. The previous code ran four PSM modes over three image
    // variants and concatenated every result, which repeated the whole sheet in
    // the parser's input (expenses were counted once per pass).
    let text = await recognizePass(worker, prepared, "6");
    let digits = countDigits(text);
    if (digits < 12) {
      const alt = await recognizePass(worker, prepared, "4");
      if (countDigits(alt) > digits) {
        text = alt;
        digits = countDigits(alt);
      }
    }
    if (digits < 12) {
      // Last resort for faint handwriting: digits-only pass. It carries no
      // labels, so it only replaces output that had almost no digits anyway.
      const numeric = await recognizePass(
        worker,
        makeNumericCanvas(prepared),
        "6",
        true,
      );
      if (countDigits(numeric) > digits) text = numeric;
    }
    return text;
  } catch {
    return "";
  } finally {
    progressSink = undefined;
  }
}

/** Forward progress without ever stepping backwards, across providers. */
function monotonicProgress(onProgress?: (p: OcrProgress) => void) {
  let reported = -1;
  return (progress: number, stage: OcrProgress["stage"]) => {
    const p = Math.max(0, Math.min(1, progress));
    if (p <= reported) return;
    reported = p;
    onProgress?.({ progress: p, stage });
  };
}

function tokenFromBrowser(): string | null {
  return getAccessToken();
}

/**
 * Gemini is attempted first for an actual File. If the provider is unavailable,
 * unauthenticated, too large, or not configured, the existing on-device OCR
 * remains the fallback so uploads never become unusable.
 */
export async function ocrImage(
  image: Blob | HTMLCanvasElement,
  onProgress?: (p: OcrProgress) => void,
): Promise<string> {
  const report = monotonicProgress(onProgress);
  report(0.05, "loading-engine");
  if (
    image instanceof Blob &&
    typeof File !== "undefined" &&
    image instanceof File
  ) {
    try {
      const ai = await geminiOcrDocument(image, undefined, tokenFromBrowser());
      if (ai.text.trim()) {
        report(1, "recognizing");
        return ai.text;
      }
    } catch {
      /* local OCR fallback */
    }
    // Cloud reading was unavailable. Show movement instead of sitting at 5%
    // while the on-device engine works.
    report(0.2, "recognizing");
  }
  return localOcrImage(image, (p) => report(0.2 + p.progress * 0.8, p.stage));
}

export async function ocrPdf(
  file: File | Blob,
  opts: {
    maxPages?: number;
    onProgress?: (p: OcrProgress) => void;
    password?: string;
    onPageText?: (pageNumber: number, text: string) => void;
  } = {},
): Promise<string> {
  const {
    maxPages = Number.POSITIVE_INFINITY,
    onProgress,
    password,
    onPageText,
  } = opts;
  // For PDFs, Gemini sees the original document instead of a lossy browser
  // screenshot. This is the preferred path for scanned statements and mixed PDFs.
  if (typeof File !== "undefined" && file instanceof File) {
    try {
      onProgress?.({ progress: 0.05, stage: "loading-engine" });
      const ai = await geminiOcrDocument(file, undefined, tokenFromBrowser());
      if (ai.text.trim()) {
        onProgress?.({ progress: 1, stage: "recognizing" });
        onPageText?.(1, ai.text);
        return ai.text;
      }
    } catch {
      /* local PDF OCR fallback */
    }
  }
  let pdf: Awaited<ReturnType<typeof loadPdfDocument>> | null = null;
  try {
    onProgress?.({ progress: 0, stage: "rendering" });
    pdf = await loadPdfDocument(
      new Uint8Array(await file.arrayBuffer()),
      password,
    );
    const count = Math.min(pdf.numPages, maxPages);
    let text = "";
    for (let p = 1; p <= count; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 2.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const pageText = await localOcrImage(canvas, (progress) =>
        onProgress?.({
          progress: count > 0 ? (p - 1 + progress.progress) / count : 0,
          stage: progress.stage,
        }),
      );
      if (pageText.trim()) {
        text += `${pageText}\n`;
        onPageText?.(p, pageText);
      }
      page.cleanup?.();
      canvas.width = canvas.height = 1;
      if (p % 5 === 0 || p === count) {
        onProgress?.({
          progress: count > 0 ? p / count : 1,
          stage: "rendering",
        });
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }
    return text;
  } catch {
    return "";
  } finally {
    try {
      pdf?.cleanup?.();
      pdf?.destroy?.();
    } catch {}
  }
}

export async function ocrAnyFile(
  file: File | Blob,
  opts: { maxPages?: number; onProgress?: (p: OcrProgress) => void } = {},
): Promise<string> {
  const type = file.type || "";
  const name = file instanceof File ? file.name.toLowerCase() : "";
  if (
    type.startsWith("image/") ||
    type === "application/pdf" ||
    name.endsWith(".pdf")
  ) {
    // Fuel Sales Tracking is the primary handwritten-number consumer of this
    // generic upload API. Use structured Gemini extraction and convert it into
    // the existing deterministic parser format; if Gemini fails, ocrImage/PDF
    // falls back to local OCR exactly as before.
    if (typeof File !== "undefined" && file instanceof File) {
      try {
        const fuel = await geminiExtractFuelSales(
          file,
          undefined,
          tokenFromBrowser(),
        );
        const text = fuelGeminiResultToSalesText(fuel);
        if (text.trim()) return text;
      } catch {
        /* fallback */
      }
    }
    if (type.startsWith("image/")) return ocrImage(file, opts.onProgress);
    return ocrPdf(file, opts);
  }
  return "";
}

export async function extractPdfText(
  file: File | Blob,
  maxPages = 5,
): Promise<string> {
  const pdf = await loadPdfDocument(new Uint8Array(await file.arrayBuffer()));
  let text = "";
  const pages = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    text +=
      content.items.map((it) => ("str" in it ? it.str : "")).join(" ") + "\n";
    page.cleanup?.();
  }
  pdf.cleanup?.();
  pdf.destroy?.();
  return text;
}
/** The text of a PDF with one line per printed line, so tables stay readable. */
export async function extractPdfLines(
  file: File | Blob,
  maxPages = 4,
): Promise<string> {
  const pdf = await loadPdfDocument(new Uint8Array(await file.arrayBuffer()));
  const lines: string[] = [];
  for (let p = 1; p <= Math.min(pdf.numPages, maxPages); p++) {
    const page = await pdf.getPage(p);
    const rows = new Map<number, Array<{ x: number; str: string }>>();
    const { items } = await page.getTextContent();
    for (const it of items as Array<{ str?: string; transform: number[] }>) {
      if (!it.str?.trim()) continue;
      const y = it.transform[5];
      const row = [...rows.keys()].find((k) => Math.abs(k - y) < 4) ?? y;
      rows.set(row, [
        ...(rows.get(row) ?? []),
        { x: it.transform[4], str: it.str },
      ]);
    }
    for (const [, cells] of [...rows].sort((a, b) => b[0] - a[0]))
      lines.push(
        cells
          .sort((a, b) => a.x - b.x)
          .map((i) => i.str)
          .join(" "),
      );
    page.cleanup?.();
  }
  pdf.cleanup?.();
  pdf.destroy?.();
  return lines.join("\n");
}
export interface SmartPdfTextResult {
  text: string;
  method: "pdf-text" | "ocr" | "none";
}
export async function extractPdfTextSmart(
  file: File | Blob,
  opts: {
    maxPages?: number;
    minCharsPerPage?: number;
    onProgress?: (p: OcrProgress) => void;
  } = {},
): Promise<SmartPdfTextResult> {
  const { maxPages = 5, minCharsPerPage = 20, onProgress } = opts;
  try {
    const text = await extractPdfText(file, maxPages);
    if (text.trim().length >= minCharsPerPage)
      return { text, method: "pdf-text" };
  } catch {}
  const ocrText = await ocrPdf(file, { maxPages, onProgress });
  if (ocrText.trim()) return { text: ocrText, method: "ocr" };
  return { text: "", method: "none" };
}

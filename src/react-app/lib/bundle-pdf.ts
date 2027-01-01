/**
 * A PDF with many papers in it: a tender, a folder that was scanned in one go.
 *
 * Such a file is too big to send as it is, and most of it is pictures of pages.
 * Here each page is looked at: printed pages give their words, scanned ones
 * become small pictures that are sent a few at a time, and sheets that only
 * stand between two papers ("Next page") are left out.
 */
import { loadPdfDocument } from "@/react-app/lib/pdf-loader";

export interface BundlePage {
  n: number;
  /** The printed words, "" for a scan. */
  text: string;
  scan: boolean;
}
export interface Bundle {
  pages: BundlePage[];
  /** Pages that are the same sheet again and again. */
  skipped: number[];
  /** Left unread because the file is longer than can be read at once. */
  tooMany: number;
  /** A page as a picture, its longest side in pixels. */
  picture: (n: number, side?: number, quality?: number) => Promise<Blob>;
  close: () => void;
}
const MOST_PAGES = 150;
/** Printed words on a page before it counts as printed and not as a scan. */
const PRINTED = 60;

/** The same small picture at least three times is a sheet in between. */
export function sheetsBetween(marks: Map<number, string>): number[] {
  const by = new Map<string, number[]>();
  for (const [n, m] of marks) by.set(m, [...(by.get(m) || []), n]);
  return [...by.values()].filter((l) => l.length >= 3).flat();
}
export const inGroups = <T>(list: T[], most: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / most) }, (_, i) =>
    list.slice(i * most, (i + 1) * most),
  );

/** Opens the file and can draw its pages. */
async function opened(file: File) {
  const pdf = await loadPdfDocument(new Uint8Array(await file.arrayBuffer()));
  const draw = async (n: number, side: number) => {
    const page = await pdf.getPage(n);
    const one = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: side / Math.max(one.width, one.height),
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d", { willReadFrequently: side < 100 })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    page.cleanup?.();
    return { canvas, ctx };
  };
  const picture = async (n: number, side = 1500, quality = 0.62) => {
    const { canvas } = await draw(n, side);
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", quality),
    );
    canvas.width = 0;
    if (!blob) throw new Error("A page could not be drawn.");
    return blob;
  };
  return { pdf, draw, picture, close: () => pdf.destroy?.() };
}

/** Single pages as pictures, to keep each paper beside its own record. */
export async function pagePictures(
  file: File,
  pages: number[],
): Promise<Map<number, File>> {
  const b = await opened(file);
  const out = new Map<number, File>();
  try {
    for (const n of new Set(pages))
      out.set(
        n,
        new File(
          [await b.picture(n, 1800, 0.8)],
          `${file.name.replace(/\.pdf$/i, "")} page ${n}.jpg`,
          { type: "image/jpeg" },
        ),
      );
  } finally {
    b.close();
  }
  return out;
}

export async function openBundle(file: File): Promise<Bundle> {
  const { pdf, draw, picture, close } = await opened(file);
  const pages: BundlePage[] = [];
  const marks = new Map<number, string>();
  const last = Math.min(pdf.numPages, MOST_PAGES);
  for (let n = 1; n <= last; n++) {
    const page = await pdf.getPage(n);
    const rows = new Map<number, Array<{ x: number; s: string }>>();
    const { items } = await page.getTextContent();
    for (const it of items as Array<{ str?: string; transform: number[] }>) {
      if (!it.str?.trim()) continue;
      const y = it.transform[5];
      const row = [...rows.keys()].find((k) => Math.abs(k - y) < 4) ?? y;
      rows.set(row, [
        ...(rows.get(row) ?? []),
        { x: it.transform[4], s: it.str },
      ]);
    }
    const text = [...rows]
      .sort((a, b) => b[0] - a[0])
      .map(([, c]) =>
        c
          .sort((a, b) => a.x - b.x)
          .map((i) => i.s)
          .join(" "),
      )
      .join("\n");
    const scan = text.replace(/\s+/g, "").length < PRINTED;
    pages.push({ n, text: scan ? "" : text, scan });
    if (scan) {
      const { canvas, ctx } = await draw(n, 28);
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let mark = `${canvas.width}x${canvas.height}:`;
      for (let i = 0; i < d.length; i += 4)
        mark += Math.round((d[i] + d[i + 1] + d[i + 2]) / 96).toString(36);
      marks.set(n, mark);
    }
  }
  const skipped = sheetsBetween(marks);
  return {
    pages: pages.filter((p) => !skipped.includes(p.n)),
    skipped,
    tooMany: pdf.numPages - last,
    picture,
    close,
  };
}

const asDataUrl = (b: Blob) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(b);
  });

/** A few pages as one small PDF, each page a picture. */
export async function smallPdf(
  bundle: Pick<Bundle, "picture">,
  pages: number[],
  name: string,
): Promise<File> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  // Always the same bytes for the same pages: a reading is not paid twice.
  doc.setCreationDate(new Date(0));
  doc.setFileId("0".repeat(32));
  for (const [i, n] of pages.entries()) {
    if (i) doc.addPage();
    doc.addImage(
      await asDataUrl(await bundle.picture(n)),
      "JPEG",
      0,
      0,
      210,
      297,
    );
  }
  return new File([doc.output("blob")], name, { type: "application/pdf" });
}

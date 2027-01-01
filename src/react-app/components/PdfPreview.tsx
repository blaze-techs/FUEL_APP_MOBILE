/* Shows the real PDF, drawn on the page. Nothing opens in a new window, so it
 * also works on phones and in the installed app. */
import { Download, Loader2, Printer, Share2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { outputPdf, type BuiltPdf } from "@/react-app/lib/invoice-pdf";
import { toastError } from "@/react-app/lib/toast";

/** Draw the pages of a PDF into a box. */
export function Pages({ pdf }: { pdf: BuiltPdf | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!pdf) return;
    let gone = false;
    void (async () => {
      try {
        const { loadPdfDocument } = await import("@/react-app/lib/pdf-loader");
        const doc = await loadPdfDocument(await pdf.blob.arrayBuffer());
        const made: HTMLCanvasElement[] = [];
        for (let n = 1; n <= doc.numPages && !gone; n++) {
          const page = await doc.getPage(n);
          const viewport = page.getViewport({ scale: 2 });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.className = "mb-3 w-full bg-white shadow";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${pdf.title}, page ${n}`);
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("No canvas");
          await page.render({ canvasContext: ctx, viewport }).promise;
          made.push(canvas);
        }
        // All at once, so that the old pages stay until the new are there.
        if (!gone) {
          box.current?.replaceChildren(...made);
          setFailed(false);
        }
        void doc.destroy?.();
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    return () => {
      gone = true;
    };
  }, [pdf]);
  return (
    <>
      {failed && (
        <p className="p-4 text-sm">
          The preview cannot be drawn on this device. The download still works.
        </p>
      )}
      <div ref={box} />
    </>
  );
}

const run = async (pdf: BuiltPdf, action: "download" | "share") => {
  try {
    await outputPdf(pdf, action);
  } catch {
    toastError("The PDF could not be given out. Try again.");
  }
};

function printPdf(pdf: BuiltPdf) {
  const url = URL.createObjectURL(pdf.blob);
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0";
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      void run(pdf, "download");
    }
  };
  document.body.append(frame);
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 300_000);
}

export function PdfButtons({ pdf }: { pdf: BuiltPdf | null }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        disabled={!pdf}
        className="btn btn-primary"
        onClick={() => pdf && void run(pdf, "download")}
      >
        <Download size={16} /> Download PDF
      </button>
      <button
        type="button"
        disabled={!pdf}
        className="btn btn-outline"
        onClick={() => pdf && void run(pdf, "share")}
      >
        <Share2 size={16} /> Share
      </button>
      <button
        type="button"
        disabled={!pdf}
        className="btn btn-outline"
        onClick={() => pdf && printPdf(pdf)}
      >
        <Printer size={16} /> Print
      </button>
    </div>
  );
}

/** Builds again a moment after the last change. `signature` says when. */
export function useBuiltPdf(
  build: () => Promise<BuiltPdf>,
  signature: string,
): BuiltPdf | null {
  const [pdf, setPdf] = useState<BuiltPdf | null>(null);
  const latest = useRef(build);
  latest.current = build;
  useEffect(() => {
    let gone = false;
    const t = setTimeout(() => {
      latest
        .current()
        .then((p) => !gone && setPdf(p))
        .catch((e) => console.error("PDF preview failed:", e));
    }, 400);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [signature]);
  return pdf;
}

/** The document as it is being written, next to the form. */
export function LivePreview({
  build,
  signature,
}: {
  build: () => Promise<BuiltPdf>;
  signature: string;
}) {
  const pdf = useBuiltPdf(build, signature);
  return (
    <section
      aria-label="Preview"
      className="space-y-3 rounded-xl border border-gray-200 bg-gray-100 p-3 dark:border-gray-700 dark:bg-gray-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Preview</h3>
        <PdfButtons pdf={pdf} />
      </div>
      <div className="max-h-[80vh] overflow-y-auto">
        {pdf ? (
          <Pages pdf={pdf} />
        ) : (
          <p className="flex items-center justify-center gap-2 p-10 text-sm">
            <Loader2 size={16} className="animate-spin" /> Drawing
          </p>
        )}
      </div>
    </section>
  );
}

/** A saved document, full size. */
export function PdfDialog({
  title,
  build,
  onClose,
}: {
  title: string;
  build: () => Promise<BuiltPdf>;
  onClose: () => void;
}) {
  const pdf = useBuiltPdf(build, title);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-xl bg-white text-gray-900 dark:bg-gray-800 dark:text-white">
        <div className="flex items-center gap-2 border-b border-gray-200 p-3 dark:border-gray-700">
          <h3 className="min-w-0 flex-1 truncate font-semibold">{title}</h3>
          <button
            type="button"
            aria-label="Close"
            className="p-2"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto bg-gray-100 p-3 dark:bg-gray-900">
          {pdf ? (
            <Pages pdf={pdf} />
          ) : (
            <p className="p-10 text-center">Drawing</p>
          )}
        </div>
        <div className="border-t border-gray-200 p-3 dark:border-gray-700">
          <PdfButtons pdf={pdf} />
        </div>
      </div>
    </div>
  );
}

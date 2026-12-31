import { useMemo, useState } from "react";
import { Copy, Download, MessageCircle, Printer } from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { monthReport } from "@/react-app/lib/shift-close";
import type { ShiftDraft, ShiftResult } from "@/react-app/lib/shift-close";
import {
  FORMAT_LABELS,
  combinedFormat,
  longShift,
  monthFormat,
  nozzleFormat,
  pumpFormat,
  salesFormat,
  type FormatName,
} from "@/react-app/lib/shift-formats";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { printHtml } from "@/react-app/lib/unified-print";

/** WhatsApp's *bold* and _italic_ as HTML. */
export function whatsappHtml(text: string): string {
  const safe = text.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
  return safe
    .split("\n")
    .map((l) =>
      l
        .replace(/\*([^*]+)\*/g, "<b>$1</b>")
        .replace(/(^|[\s-])_(.+)_$/g, "$1<i>$2</i>"),
    )
    .join("\n");
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastSuccess("Copied. Paste it in WhatsApp.");
  } catch {
    toastError("This browser did not allow copying. Select the text instead.");
  }
}

export const whatsapp = (text: string) =>
  window.open(
    `https://wa.me/?text=${encodeURIComponent(text)}`,
    "_blank",
    "noopener,noreferrer",
  );

export default function ShiftFormats({
  draft,
  result,
  history,
  final,
}: {
  draft: ShiftDraft;
  result: ShiftResult;
  history: Record<string, any>;
  final: boolean;
}) {
  const { currentStation } = useStations();
  const [format, setFormat] = useState<FormatName>("combined");
  const text = useMemo(() => {
    if (format === "sales") return salesFormat(draft, result);
    if (format === "pump") return pumpFormat(result);
    if (format === "nozzle") return nozzleFormat(result);
    if (format === "month")
      return monthFormat(
        monthReport(history, result.key.slice(0, 7), result.key),
        currentStation?.name || "Fuel station",
      );
    return combinedFormat(draft, result, { history, final });
  }, [format, draft, result, history, final, currentStation?.name]);
  const name = `${longShift(result.key)} ${FORMAT_LABELS[format]}`;

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="card space-y-3" data-section="shift-formats">
      <h3 className="text-lg font-bold">Report</h3>
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist">
        {(Object.keys(FORMAT_LABELS) as FormatName[]).map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={format === f}
            onClick={() => setFormat(f)}
            className={`shrink-0 rounded-lg border px-3 py-2 text-sm font-medium ${
              format === f
                ? "border-amber-500 bg-amber-100 text-amber-900"
                : "border-gray-300 dark:border-gray-600"
            }`}
          >
            {FORMAT_LABELS[f]}
          </button>
        ))}
      </div>
      <pre
        className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-gray-200 bg-gray-50 p-3 font-sans text-sm leading-6 text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
        aria-label={FORMAT_LABELS[format]}
        dangerouslySetInnerHTML={{ __html: whatsappHtml(text) }}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void copyText(text)}
        >
          <Copy size={16} /> Copy
        </button>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => whatsapp(text)}
        >
          <MessageCircle size={16} /> WhatsApp
        </button>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() =>
            void printHtml(
              `<pre style="font:13px/1.5 Arial,sans-serif;white-space:pre-wrap">${whatsappHtml(text)}</pre>`,
              { title: name },
            ).catch((e) => toastError((e as Error).message))
          }
        >
          <Printer size={16} /> Print
        </button>
        <button type="button" className="btn btn-outline" onClick={download}>
          <Download size={16} /> Text file
        </button>
      </div>
    </section>
  );
}

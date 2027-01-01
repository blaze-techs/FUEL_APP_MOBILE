/* Station Page: what customers see when they scan the code at the pump, and
 * everything to get them there. The page itself is put online by
 * hooks/useStationPage, and designed in Web Studio. */
import {
  documentLogo,
  fitInside,
  stationLogo,
} from "@/react-app/lib/document-logo";
import {
  Copy,
  ExternalLink,
  Globe,
  Megaphone,
  MessageSquare,
  Palette,
  Printer,
  QrCode,
  RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PdfDialog } from "@/react-app/components/PdfPreview";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useStationPage } from "@/react-app/hooks/useStationPage";
import { todayLocalISO } from "@/react-app/lib/dates";
import { fileSafe, type BuiltPdf } from "@/react-app/lib/invoice-pdf";
import {
  computeOpenStatus,
  dayLabel,
  miniSiteUrl,
  orderedHours,
  type MiniSiteHours,
  type PublishedMiniSite,
} from "@/react-app/lib/mini-site-service";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const qrImage = async (url: string, width: number): Promise<string> => {
  const QR = (await import("qrcode")).default;
  return QR.toDataURL(url, {
    width,
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#0a0e17", light: "#ffffff" },
  });
};

/** A page to print and hang at the pump. */
async function poster(
  doc: PublishedMiniSite,
  url: string,
  withPrices: boolean,
): Promise<BuiltPdf> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const w = pdf.internal.pageSize.getWidth();
  const mid = w / 2;
  pdf.setFillColor(10, 14, 23);
  pdf.rect(0, 0, w, 62, "F");
  pdf.setTextColor(255, 255, 255);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(30);
  const logo = await documentLogo(doc.logoUrl || stationLogo());
  // The logo stands on a white card at the left, the name beside it.
  const box = logo?.width ? fitInside(logo.width, logo.height, 36, 30) : null;
  if (logo && box) {
    pdf.setFillColor(255, 255, 255);
    pdf.roundedRect(14, 10, 42, 36, 2, 2, "F");
    pdf.addImage(
      logo.url,
      "PNG",
      35 - box.w / 2,
      28 - box.h / 2,
      box.w,
      box.h,
      undefined,
      "FAST",
    );
    pdf.setFontSize(26);
  }
  const nameMid = box ? (60 + w - 14) / 2 : mid;
  const name = pdf
    .splitTextToSize(doc.siteName, box ? w - 78 : w - 30)
    .slice(0, 2);
  pdf.text(name, nameMid, name.length > 1 ? 24 : 32, { align: "center" });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(15);
  pdf.text("Scan for today's prices and opening hours", mid, 52, {
    align: "center",
  });
  const size = withPrices && doc.prices.length ? 92 : 130;
  pdf.addImage(await qrImage(url, 900), "PNG", mid - size / 2, 72, size, size);
  let y = 72 + size + 12;
  pdf.setTextColor(20, 20, 20);
  if (withPrices)
    for (const p of doc.prices.slice(0, 5)) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(20);
      pdf.text(p.label, 32, y);
      pdf.setFont("helvetica", "bold");
      pdf.text(`${doc.currencySymbol} ${formatNumber(p.price, 2)}`, w - 32, y, {
        align: "right",
      });
      pdf.setDrawColor(210, 210, 210);
      pdf.line(32, y + 4, w - 32, y + 4);
      y += 14;
    }
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(12);
  pdf.text(
    [doc.phone, url.replace(/^https?:\/\//, "")].filter(Boolean) as string[],
    mid,
    276,
    { align: "center" },
  );
  if (withPrices) {
    pdf.setFontSize(9);
    pdf.text(`Prices on ${todayLocalISO()}`, mid, 290, { align: "center" });
  }
  return {
    blob: pdf.output("blob"),
    filename: `${fileSafe(doc.siteName)}_poster.pdf`,
    title: "Poster",
  };
}

export default function StationPageCard() {
  const { currentStation } = useStations();
  const page = useStationPage();
  const { config, online, prices, oldPrices, currency } = page;
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState<"prices" | "code" | null>(null);
  const [notice, setNotice] = useState("");
  const [until, setUntil] = useState("");
  const [hours, setHours] = useState<MiniSiteHours[] | null>(null);
  const qr = useRef<HTMLImageElement>(null);
  const url = online ? miniSiteUrl(page.liveSlug) : "";

  useEffect(() => {
    setNotice(config.notice || "");
    setUntil(config.noticeUntil || "");
  }, [config.notice, config.noticeUntil]);
  useEffect(() => {
    if (!url) return;
    let off = false;
    void qrImage(url, 480).then((src) => {
      if (!off && qr.current) qr.current.src = src;
    });
    return () => {
      off = true;
    };
  }, [url]);

  const put = async (
    change: Parameters<typeof page.publish>[0],
    said: string,
  ) => {
    setBusy(true);
    const ok = await page.publish(change).catch(() => false);
    setBusy(false);
    if (ok) toastSuccess(said);
    else
      toastError(
        "The page was not changed. Check the connection and try again.",
      );
    return ok;
  };
  const text = (d: PublishedMiniSite) =>
    [
      `${d.siteName}, prices on ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long" })}:`,
      ...d.prices.map(
        (p) => `${p.label}: ${d.currencySymbol} ${formatNumber(p.price, 2)}`,
      ),
      url,
    ].join("\n");

  if (page.loading)
    return <p className="p-6 text-sm">Looking for the station page.</p>;
  if (!online)
    return (
      <div className="card space-y-3">
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <Globe size={20} /> Your station page is not online
        </h3>
        <p className="text-sm">
          One page with today's prices, opening hours, phone number and the way
          to {currentStation?.name || "the station"}. Customers open it from a
          code at the pump, without an account.
        </p>
        {prices.length === 0 && (
          <p className="text-sm text-amber-800 dark:text-amber-300">
            There are no fuel prices yet. Set them in Fuel Type Manager first.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void put({}, "Your page is online.")}
          >
            <Globe size={16} /> {busy ? "Putting it online" : "Put it online"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("webstudio", { subTab: "mini" })}
          >
            <Palette size={16} /> Design it first
          </button>
        </div>
      </div>
    );

  const open = computeOpenStatus(online.hours, new Date(), online.timezone);
  const today = new Date().getDay();
  const shownHours = hours ?? config.hours;
  return (
    <div className="space-y-4" data-ux-surface="station-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-lg font-bold">
            <Globe size={20} className="text-amber-600 dark:text-amber-400" />
            Station Page
          </h3>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-sm underline"
          >
            {url.replace(/^https?:\/\//, "")}
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline"
          >
            <ExternalLink size={16} /> Open
          </a>
          <button
            type="button"
            className="btn btn-outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                toastSuccess("Link copied.");
              } catch {
                toastError("The link could not be copied.");
              }
            }}
          >
            <Copy size={16} /> Copy link
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigateToTab("webstudio", { subTab: "mini" })}
          >
            <Palette size={16} /> Design
          </button>
        </div>
      </div>

      {oldPrices.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950"
        >
          <span className="min-w-[12rem] flex-1">
            Customers see old prices for{" "}
            {oldPrices.map((p) => p.label).join(", ")}.
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void put({}, "The page shows today's prices.")}
          >
            <RefreshCw size={16} /> Show today's prices
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Visits"
          value={page.views === null ? "Not known" : page.views}
        />
        <Stat
          label="Now"
          value={!open.label ? "No hours set" : open.open ? "Open" : "Closed"}
          note={open.label}
          tone={open.open ? "good" : "plain"}
        />
        <Stat label="Prices shown" value={online.prices.length} />
        <Stat
          label="Last change"
          value={new Date(online.updatedAt).toLocaleDateString("en-GB", {
            dateStyle: "medium",
          })}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <section className="card space-y-3" aria-label="What customers see">
          <h4 className="font-semibold">What customers see</h4>
          {online.notice &&
            (!online.noticeUntil || online.noticeUntil >= todayLocalISO()) && (
              <p className="rounded-lg bg-amber-400 p-2 text-center text-sm font-semibold text-gray-950">
                {online.notice}
              </p>
            )}
          <div>
            <p className="text-lg font-bold">{online.siteName}</p>
            {online.tagline && <p className="text-sm">{online.tagline}</p>}
          </div>
          {online.prices.length === 0 ? (
            <Empty>No prices on the page.</Empty>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {online.prices.map((p) => (
                <li key={p.label} className="flex justify-between py-2">
                  {p.label}
                  <strong className="tabular-nums">
                    {online.currencySymbol} {formatNumber(p.price, 2)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {[online.phone, online.address].filter(Boolean).join(", ")}
          </p>
        </section>

        <section className="card space-y-3 text-center" aria-label="Code">
          <h4 className="flex items-center justify-center gap-2 font-semibold">
            <QrCode size={18} /> Code for the pump
          </h4>
          <img
            ref={qr}
            alt={`Code that opens the page of ${online.siteName}`}
            className="mx-auto h-44 w-44 rounded-lg bg-white p-2"
          />
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setPrinting("prices")}
            >
              <Printer size={16} /> Poster with prices
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPrinting("code")}
            >
              <Printer size={16} /> Poster without
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={async () => {
                const a = document.createElement("a");
                a.href = await qrImage(url, 1024);
                a.download = `${config.slug}-code.png`;
                a.click();
              }}
            >
              Code as a picture
            </button>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-300">
            The poster without prices stays right when they change.
          </p>
        </section>

        <section className="card space-y-3" aria-label="Tell customers">
          <h4 className="flex items-center gap-2 font-semibold">
            <Megaphone size={18} /> Tell customers
          </h4>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  notice: notice.trim(),
                  noticeUntil: notice.trim() ? until : "",
                },
                notice.trim() ? "The notice is online." : "The notice is off.",
              );
            }}
          >
            <Field label="Notice on top of the page">
              <input
                className={inputClass}
                maxLength={200}
                placeholder="Diesel is back from 2 pm"
                value={notice}
                onChange={(e) => setNotice(e.target.value)}
              />
            </Field>
            <Field label="Until, or empty">
              <input
                type="date"
                min={todayLocalISO()}
                className={inputClass}
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </Field>
            <button
              type="submit"
              className="btn btn-outline"
              disabled={
                busy ||
                (notice.trim() === (config.notice || "") &&
                  until === (config.noticeUntil || ""))
              }
            >
              {notice.trim() || !config.notice ? "Show notice" : "Take it off"}
            </button>
          </form>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              window.open(
                `https://wa.me/?text=${encodeURIComponent(text(online))}`,
                "_blank",
                "noopener",
              )
            }
          >
            <MessageSquare size={16} /> Prices on WhatsApp
          </button>
          <button
            type="button"
            className="block text-sm underline"
            onClick={() =>
              navigateToTab("communication", {
                subTab: "messages",
                text: text(online),
              })
            }
          >
            Send the prices to customers or members
          </button>
        </section>
      </div>

      <section className="card space-y-3" aria-label="Opening hours">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Opening hours</h4>
          {hours ? (
            <span className="flex gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={async () => {
                  if (hours.some((h) => !h.closed && (!h.open || !h.close)))
                    return toastError("Enter both times, or tick closed.");
                  if (
                    await put(
                      { hours, hoursSet: true },
                      "The new hours are online.",
                    )
                  )
                    setHours(null);
                }}
              >
                Save hours
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setHours(null)}
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setHours(config.hours.map((h) => ({ ...h })))}
            >
              Change
            </button>
          )}
        </div>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {orderedHours(shownHours).map((h) => {
            const change = (d: Partial<MiniSiteHours>) =>
              setHours((l) =>
                (l || []).map((x) => (x.day === h.day ? { ...x, ...d } : x)),
              );
            return (
              <li
                key={h.day}
                className={`rounded-lg border p-2 text-sm ${h.day === today ? "border-amber-500" : "border-gray-200 dark:border-gray-700"}`}
              >
                <span className="font-medium">{dayLabel(h.day)}</span>
                {hours ? (
                  <span className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      type="time"
                      aria-label={`${dayLabel(h.day)} opens`}
                      className={`${inputClass} !w-28`}
                      disabled={h.closed}
                      value={h.open}
                      onChange={(e) => change({ open: e.target.value })}
                    />
                    <input
                      type="time"
                      aria-label={`${dayLabel(h.day)} closes`}
                      className={`${inputClass} !w-28`}
                      disabled={h.closed}
                      value={h.close}
                      onChange={(e) => change({ close: e.target.value })}
                    />
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={h.closed}
                        onChange={(e) => change({ closed: e.target.checked })}
                      />
                      Closed
                    </label>
                  </span>
                ) : (
                  <span className="block text-gray-600 dark:text-gray-300">
                    {h.closed ? "Closed" : `${h.open} to ${h.close}`}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      {printing && (
        <PdfDialog
          title={printing === "prices" ? "Poster with prices" : "Poster"}
          build={() =>
            poster(
              { ...online, prices, currencySymbol: currency },
              url,
              printing === "prices",
            )
          }
          onClose={() => setPrinting(null)}
        />
      )}
    </div>
  );
}

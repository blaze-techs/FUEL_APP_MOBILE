/**
 * The design of the station's public page, and putting it online. What the
 * page says about the station comes from the station itself; only what is
 * written here on purpose is different.
 */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Globe,
  Link2,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Share2,
  TextCursorInput,
  Trash2,
  X,
} from "lucide-react";
import Modal from "@/react-app/components/ui/Modal";
import PictureField from "@/react-app/components/ui/PictureField";
import { Ask, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useStationPage } from "@/react-app/hooks/useStationPage";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import {
  DEFAULT_HOURS,
  detailOf,
  dayLabel,
  isValidMiniSiteSlug,
  MINI_SITE_PRESETS,
  MINI_SITE_SECTIONS,
  miniSiteUrl,
  orderedHours,
  slugFromStationName,
  slugify,
  type MiniSiteConfig,
  type MiniSiteHours,
  type OwnDetail,
} from "@/react-app/lib/mini-site-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const ExternalMiniSiteManager = lazy(
  () => import("@/react-app/components/ExternalMiniSiteManager"),
);
const StationPageView = lazy(() =>
  import("@/react-app/pages/MiniSite").then((m) => ({
    default: m.StationPageView,
  })),
);

type Part = "online" | "text" | "look" | "links";
const PARTS: Array<[Part, string, typeof Globe]> = [
  ["online", "Address and visits", Globe],
  ["text", "Text, contacts and hours", TextCursorInput],
  ["look", "Look and parts", Palette],
  ["links", "Links for customers", Link2],
];
const box =
  "space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const h3 = "font-semibold text-gray-900 dark:text-white";
const small = "text-sm text-gray-700 dark:text-gray-300";

const DETAILS: Array<[OwnDetail, string, string]> = [
  ["headline", "Name at the top", "the name of the station"],
  ["phone", "Phone", "Settings, Business"],
  ["email", "Email", "Settings, Business"],
  ["address", "Address", "Settings, Business"],
];
const SOCIALS = [
  ["facebook", "Facebook"],
  ["instagram", "Instagram"],
  ["x", "X"],
  ["tiktok", "TikTok"],
  ["youtube", "YouTube"],
  ["linkedin", "LinkedIn"],
] as const;

export default function MiniSiteManager() {
  const { currentStation } = useStations();
  const page = useStationPage();
  const { config, facts, online, update } = page;
  const [part, setPart] = useState<Part>("online");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [off, setOff] = useState(false);
  const live = !!online && !online.movedTo;
  const url = miniSiteUrl(live ? page.liveSlug : config.slug);

  const publish = async () => {
    if (!isValidMiniSiteSlug(config.slug)) {
      setPart("online");
      return toastError(
        "Choose the web address first: at least 3 letters, numbers or dashes.",
      );
    }
    setBusy(true);
    const wanted = config.slug;
    const ok = await page.publish().catch(() => false);
    setBusy(false);
    if (!ok)
      return toastError(
        "The page was not put online. Check your connection and try again.",
      );
    toastSuccess(
      live && page.liveSlug !== wanted
        ? "The page is online. The old address leads to the new one."
        : "Visitors see this page now.",
    );
  };

  return (
    <div className="space-y-4">
      <div
        role="status"
        className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
      >
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${live ? "bg-emerald-600 text-white" : "bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200"}`}
        >
          {page.loading ? (
            <Loader2 size={20} className="animate-spin" />
          ) : (
            <Globe size={20} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className={h3}>
            {page.loading
              ? "Looking for your page"
              : !live
                ? "Your page is not online"
                : page.waiting
                  ? "Online, with changes that visitors cannot see yet"
                  : "Online and up to date"}
          </p>
          <p className="break-all text-sm text-gray-600 dark:text-gray-300">
            {live
              ? url.replace(/^https?:\/\//, "")
              : "Customers find your prices, hours and the way to you there."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setPreview(true)}
          >
            <Eye size={16} /> Preview
          </button>
          {live && (
            <a
              className="btn btn-outline"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={16} /> Open
            </a>
          )}
          {(!live || page.waiting) && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || page.loading || !page.loaded}
              onClick={() => void publish()}
            >
              <Globe size={16} />
              {busy
                ? "One moment…"
                : live
                  ? "Put the changes online"
                  : "Put it online"}
            </button>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Parts of the design"
        className="flex flex-wrap gap-2"
      >
        {PARTS.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={part === id}
            onClick={() => setPart(id)}
            className={`btn ${part === id ? "btn-primary" : "btn-outline"}`}
          >
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>

      {part === "online" && (
        <Online page={page} live={live} url={url} onOff={() => setOff(true)} />
      )}
      {part === "text" && <Texts config={config} page={page} />}
      {part === "look" && <Look config={config} update={update} />}
      {part === "links" && (
        <Suspense fallback={<p className={small}>One moment…</p>}>
          <ExternalMiniSiteManager
            stationIdOverride={currentStation?.id}
            stationConfig={config}
          />
        </Suspense>
      )}

      {preview && (
        <Modal
          label="Preview of the page"
          onClose={() => setPreview(false)}
          className="w-full max-w-5xl overflow-hidden rounded-xl bg-white dark:bg-gray-900"
        >
          <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-2 dark:border-gray-700 dark:bg-gray-900">
            <p className={small}>
              This is how the page will be. Visitors see it after you put it
              online.
            </p>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPreview(false)}
            >
              <X size={16} /> Close
            </button>
          </div>
          <Suspense fallback={<p className="p-6 text-sm">One moment…</p>}>
            <StationPageView doc={page.page} slug={config.slug} />
          </Suspense>
        </Modal>
      )}
      {off && (
        <Ask
          title="Take the page off the internet?"
          yes="Take it off"
          onNo={() => setOff(false)}
          onYes={() => {
            setOff(false);
            void page
              .takeOff()
              .then((ok) =>
                ok
                  ? toastSuccess(
                      `${facts.name || "The station"} has no page online now.`,
                    )
                  : toastError("The page is still online. Please try again."),
              );
          }}
        >
          The link and the codes at the pumps stop working. Your texts and
          pictures stay here, so you can put it online again.
        </Ask>
      )}
    </div>
  );
}

type Page = ReturnType<typeof useStationPage>;

function Online({
  page,
  live,
  url,
  onOff,
}: {
  page: Page;
  live: boolean;
  url: string;
  onOff: () => void;
}) {
  const { config, facts, update, stats } = page;
  const code = useRef<HTMLCanvasElement>(null);
  /** While typing a dash may stand at the end. */
  const [typed, setTyped] = useState<string | null>(null);
  const valid = isValidMiniSiteSlug(config.slug);
  useEffect(() => {
    if (!live) return;
    let on = true;
    void import("qrcode").then(({ default: QR }) => {
      if (on && code.current)
        void QR.toCanvas(code.current, url, {
          width: 180,
          margin: 1,
          errorCorrectionLevel: "M",
        });
    });
    return () => {
      on = false;
    };
  }, [live, url]);
  const countries = stats?.countries || [];
  const country = (c: string) => {
    try {
      return new Intl.DisplayNames(["en"], { type: "region" }).of(c) || c;
    } catch {
      return c;
    }
  };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className={box}>
        <h3 className={h3}>Web address</h3>
        <Field
          label={`${window.location.host}/site/`}
          hint={
            !config.slug || valid
              ? live && config.slug !== page.liveSlug
                ? "When you put it online, the old address leads visitors to this one."
                : "Letters, numbers and dashes."
              : "At least 3 letters, numbers or dashes."
          }
        >
          <input
            className={inputClass}
            value={typed ?? config.slug}
            aria-invalid={!valid}
            onChange={(e) => {
              setTyped(
                e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
              );
              update({ slug: slugify(e.target.value) });
            }}
            onBlur={() => setTyped(null)}
          />
        </Field>
        {config.slug !== slugFromStationName(facts.name) && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => update({ slug: slugFromStationName(facts.name) })}
          >
            Use the name of the station
          </button>
        )}
        <label className={`flex items-start gap-2 ${small}`}>
          <input
            type="checkbox"
            className="mt-1"
            checked={config.inStep}
            onChange={(e) => update({ inStep: e.target.checked })}
          />
          <span>
            Keep prices, name, contacts, logo, hours and offers on the page the
            same as in the app, by itself
          </span>
        </label>
        <label className={`flex items-start gap-2 ${small}`}>
          <input
            type="checkbox"
            className="mt-1"
            checked={config.allowIndexing}
            onChange={(e) => update({ allowIndexing: e.target.checked })}
          />
          <span>Let Google and others find the page</span>
        </label>
        {live && (
          <button type="button" className="btn btn-outline" onClick={onOff}>
            Take the page offline
          </button>
        )}
      </section>

      {live && (
        <section className={box}>
          <h3 className={h3}>Share it</h3>
          <div className="flex flex-wrap items-center gap-4">
            <canvas
              ref={code}
              aria-label="Code that opens the page"
              className="rounded-lg bg-white"
            />
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() =>
                  void navigator.clipboard.writeText(url).then(
                    () => toastSuccess("Link copied."),
                    () => toastError("The link could not be copied."),
                  )
                }
              >
                <Copy size={16} /> Copy the link
              </button>
              <a
                className="btn btn-outline"
                href={`https://wa.me/?text=${encodeURIComponent(`${facts.name} ${url}`.trim())}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Share2 size={16} /> WhatsApp
              </a>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  if (!code.current) return;
                  const a = document.createElement("a");
                  a.href = code.current.toDataURL("image/png");
                  a.download = `${page.liveSlug}-code.png`;
                  a.click();
                }}
              >
                <Download size={16} /> Save the code
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() =>
                  navigateToTab("customers", { subTab: "stationpage" })
                }
              >
                Poster for the pump
              </button>
            </div>
          </div>
        </section>
      )}

      {live && (
        <section className={`${box} lg:col-span-2`}>
          <div className="flex items-center justify-between gap-3">
            <h3 className={h3}>Visits</h3>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void page.lookAgain()}
            >
              <RefreshCw size={16} /> Count again
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat
              label="Times opened"
              value={stats ? stats.views : "Not known now"}
            />
            <Stat
              label="Last visit"
              value={
                stats?.lastViewedAt
                  ? new Date(stats.lastViewedAt).toLocaleString("en-GB", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })
                  : "None yet"
              }
            />
            <Stat
              label="From"
              value={
                countries.length
                  ? countries.slice(0, 6).map(country).join(", ")
                  : "Not known"
              }
            />
          </div>
        </section>
      )}
    </div>
  );
}

function Texts({ config, page }: { config: MiniSiteConfig; page: Page }) {
  const { facts, update } = page;
  const own = (k: OwnDetail, on: boolean) =>
    update({
      own: on ? [...config.own, k] : config.own.filter((x) => x !== k),
      // It starts from what the page shows now.
      ...(on && { [k]: detailOf(config, facts, k) }),
    });
  const text = (
    k: "tagline" | "about" | "whatsapp" | "mapUrl" | "footerNote" | "notice",
  ) => ({
    className: inputClass,
    value: config[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update({ [k]: e.target.value }),
  });
  const day = (d: number, change: Partial<MiniSiteHours>) =>
    update({
      hoursSet: true,
      hours: config.hours.map((h) => (h.day === d ? { ...h, ...change } : h)),
    });
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className={box}>
        <h3 className={h3}>About the station</h3>
        {DETAILS.map(([k, label, from]) => {
          const mine = config.own.includes(k);
          const value = detailOf(config, facts, k);
          return (
            <div key={k}>
              {mine ? (
                <Field label={label}>
                  <input
                    className={inputClass}
                    value={config[k]}
                    onChange={(e) => update({ [k]: e.target.value })}
                  />
                </Field>
              ) : (
                <p className="text-sm">
                  <span className="block font-medium text-gray-700 dark:text-gray-200">
                    {label}
                  </span>
                  <span className="break-words text-gray-900 dark:text-white">
                    {value || "Not filled in"}
                  </span>
                </p>
              )}
              <button
                type="button"
                className="min-h-8 text-xs font-medium text-gray-700 underline dark:text-gray-300"
                onClick={() => own(k, !mine)}
              >
                {mine
                  ? `Take it from ${from}`
                  : `From ${from}. Show something else here`}
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => navigateToTab("settings", { subTab: "company" })}
        >
          Change them for the whole app
        </button>
      </section>

      <section className={box}>
        <h3 className={h3}>Your words</h3>
        <Field label="Line under the name">
          <input {...text("tagline")} maxLength={140} />
        </Field>
        <Field label="About us">
          <textarea {...text("about")} rows={5} />
        </Field>
        <Field
          label="WhatsApp number"
          hint="With the country code. Empty: the phone number above is used."
        >
          <input {...text("whatsapp")} type="tel" />
        </Field>
        <Field
          label="Map link"
          hint="Empty: the map looks for the address by itself."
        >
          <input {...text("mapUrl")} type="url" />
        </Field>
        <Field label="Line at the bottom">
          <input {...text("footerNote")} maxLength={200} />
        </Field>
      </section>

      <section className={box}>
        <h3 className={`flex items-center gap-2 ${h3}`}>
          <Clock size={16} /> Opening hours
        </h3>
        {!config.hoursSet && (
          <p className={small}>
            Not set, so the page does not show any. Are these right?
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {!config.hoursSet && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => update({ hoursSet: true })}
            >
              Yes, show these hours
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() =>
              update({
                hoursSet: true,
                hours: DEFAULT_HOURS.map((h) => ({
                  ...h,
                  open: "00:00",
                  close: "00:00",
                  closed: false,
                })),
              })
            }
          >
            Open day and night
          </button>
          {config.hoursSet && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => update({ hoursSet: false })}
            >
              Show no hours
            </button>
          )}
        </div>
        <ul className="space-y-2">
          {orderedHours(config.hours).map((h) => (
            <li
              key={h.day}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <span className="w-24 text-gray-800 dark:text-gray-200">
                {dayLabel(h.day)}
              </span>
              <label className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
                <input
                  type="checkbox"
                  checked={h.closed}
                  onChange={(e) => day(h.day, { closed: e.target.checked })}
                />
                Closed
              </label>
              {!h.closed && (
                <span className="flex items-center gap-1.5">
                  <input
                    type="time"
                    className={`${inputClass} !w-auto`}
                    aria-label={`${dayLabel(h.day)}, opens`}
                    value={h.open}
                    onChange={(e) => day(h.day, { open: e.target.value })}
                  />
                  to
                  <input
                    type="time"
                    className={`${inputClass} !w-auto`}
                    aria-label={`${dayLabel(h.day)}, closes`}
                    value={h.close}
                    onChange={(e) => day(h.day, { close: e.target.value })}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="space-y-4">
        <section className={box}>
          <div className="flex items-center justify-between gap-2">
            <h3 className={h3}>Services</h3>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                update({
                  services: [
                    ...config.services,
                    {
                      id: `svc_${Date.now().toString(36)}`,
                      title: "",
                      description: "",
                    },
                  ],
                })
              }
            >
              <Plus size={16} /> Add a service
            </button>
          </div>
          {!config.services.length && (
            <p className={small}>
              Such as car wash, LPG refill, tyre service or parking for trucks.
            </p>
          )}
          {config.services.map((s, i) => {
            const set = (c: Partial<typeof s>) =>
              update({
                services: config.services.map((x) =>
                  x.id === s.id ? { ...x, ...c } : x,
                ),
              });
            return (
              <div key={s.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    className={inputClass}
                    aria-label={`Service ${i + 1}`}
                    placeholder="Service"
                    value={s.title}
                    onChange={(e) => set({ title: e.target.value })}
                  />
                  <input
                    className={inputClass}
                    aria-label={`About service ${i + 1}`}
                    placeholder="A few words"
                    value={s.description}
                    onChange={(e) => set({ description: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Remove ${s.title || `service ${i + 1}`}`}
                  onClick={() =>
                    update({
                      services: config.services.filter((x) => x.id !== s.id),
                    })
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            );
          })}
        </section>
        <section className={box}>
          <h3 className={h3}>Social media</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {SOCIALS.map(([k, label]) => (
              <Field key={k} label={label}>
                <input
                  className={inputClass}
                  type="url"
                  placeholder="https://"
                  value={config.socials[k] || ""}
                  onChange={(e) =>
                    update({
                      socials: { ...config.socials, [k]: e.target.value },
                    })
                  }
                />
              </Field>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Look({
  config,
  update,
}: {
  config: MiniSiteConfig;
  update: Page["update"];
}) {
  const { theme } = config;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className={box}>
        <h3 className={h3}>Colours</h3>
        <div className="flex flex-wrap gap-2">
          {MINI_SITE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={theme.preset === p.id}
              title={p.description}
              onClick={() =>
                update({
                  theme: {
                    ...theme,
                    preset: p.id,
                    primary: p.primary,
                    accent: p.accent,
                  },
                })
              }
              className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm text-gray-900 dark:text-white ${theme.preset === p.id ? "border-gray-900 dark:border-white" : "border-gray-300 dark:border-gray-600"}`}
            >
              <span
                className="h-5 w-5 rounded-full"
                style={{ background: p.primary }}
              />
              {p.label}
            </button>
          ))}
        </div>
        <Field label="Your own colour" hint="For buttons and headings.">
          <input
            type="color"
            className="h-11 w-20 rounded-lg border border-gray-300 bg-white p-1 dark:border-gray-600"
            value={theme.primary}
            onChange={(e) =>
              update({ theme: { ...theme, primary: e.target.value } })
            }
          />
        </Field>
        <PictureField
          label="Wide picture at the top, such as your forecourt"
          value={config.heroImageUrl}
          onChange={(heroImageUrl) => update({ heroImageUrl })}
        />
        <p className={small}>
          The logo comes from Settings, Business. Videos have a tab of their
          own, and one of them can stand at the top.
        </p>
      </section>
      <section className={box}>
        <h3 className={h3}>What the page shows</h3>
        <p className={small}>A part without anything in it is left out.</p>
        <ul className="space-y-1">
          {MINI_SITE_SECTIONS.map((s) => (
            <li key={s.key}>
              <label className="flex min-h-11 items-start gap-2 py-1 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={config.sections.includes(s.key)}
                  onChange={(e) =>
                    update({
                      sections: MINI_SITE_SECTIONS.map((x) => x.key).filter(
                        (k) =>
                          k === s.key
                            ? e.target.checked
                            : config.sections.includes(k),
                      ),
                    })
                  }
                />
                <span className="text-gray-900 dark:text-white">
                  {s.label}
                  <span className="block text-xs text-gray-600 dark:text-gray-400">
                    {s.description}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <label className={`flex items-center gap-2 ${small}`}>
          <input
            type="checkbox"
            checked={config.showPricesInHero}
            onChange={(e) => update({ showPricesInHero: e.target.checked })}
          />
          Prices at the top too
        </label>
      </section>
    </div>
  );
}

/**
 * Web Studio: the station's public page. One tab designs the page and puts it
 * online; the others are the lists it shows.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Briefcase,
  Clapperboard,
  ExternalLink,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  MessageSquareQuote,
  Newspaper,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Users,
} from "lucide-react";
import MiniSiteManager from "@/react-app/components/MiniSiteManager";
import SubTabBar from "@/react-app/components/SubTabBar";
import VideoField from "@/react-app/components/ui/VideoField";
import { playerOf, removeStoredVideo } from "@/react-app/lib/promo-video";
import PictureViewer from "@/react-app/components/PictureViewer";
import { useAuth } from "@/react-app/context/AuthContext";
import { uploadPublicPicture } from "@/react-app/lib/public-picture";
import PictureField from "@/react-app/components/ui/PictureField";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStaff } from "@/react-app/hooks/useStaff";
import { useStationPage } from "@/react-app/hooks/useStationPage";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { todayLocalISO } from "@/react-app/lib/dates";
import { miniSiteUrl } from "@/react-app/lib/mini-site-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import {
  LISTS,
  missing,
  rowsOf,
  shortText,
  WEB_KEY,
  webSlug,
  type ListDef,
  type Row,
  type WebContent,
} from "@/react-app/lib/web-studio";

type View =
  | "mini"
  | "videos"
  | "offers"
  | "blog"
  | "team"
  | "reviews"
  | "questions"
  | "pictures"
  | "jobs";
const TABS = [
  { id: "mini", label: "Page and design", icon: Globe },
  { id: "blog", label: "News", icon: Newspaper },
  { id: "videos", label: "Videos", icon: Clapperboard },
  { id: "offers", label: "Offers", icon: Tag },
  { id: "pictures", label: "Pictures", icon: ImageIcon },
  { id: "team", label: "Team", icon: Users },
  { id: "reviews", label: "Reviews", icon: MessageSquareQuote },
  { id: "questions", label: "Questions", icon: HelpCircle },
  { id: "jobs", label: "Jobs", icon: Briefcase },
];

const OLD: Record<string, string> = {
  site: "mini",
  faqs: "questions",
  testimonials: "reviews",
};

export default function WebStudio() {
  const [view, setView] = useState<View>("mini");
  useSubTabDeepLink("webstudio", (v: string) =>
    // Older links; the site's settings are part of the design now.
    setView((OLD[v] || v) as View),
  );
  const list = (key: ListDef["key"]) => LISTS.find((l) => l.key === key)!;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Web Studio
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Your station's own web page, with today's prices.
        </p>
      </div>
      <SubTabBar
        tabs={TABS}
        active={view}
        onChange={(v) => setView(v as View)}
        host="webstudio"
      />
      {view === "mini" && <MiniSiteManager />}
      {view === "videos" && <ListEditor key="videos" def={list("videos")} />}
      {view === "offers" && <ListEditor key="offers" def={list("offers")} />}
      {view === "blog" && <ListEditor key="blog" def={list("blog")} />}
      {view === "pictures" && (
        <ListEditor key="pictures" def={list("portfolio")} />
      )}
      {view === "team" && <ListEditor key="team" def={list("team")} />}
      {view === "reviews" && (
        <ListEditor key="reviews" def={list("testimonials")} />
      )}
      {view === "questions" && (
        <ListEditor key="questions" def={list("faqs")} />
      )}
      {view === "jobs" && <ListEditor key="jobs" def={list("jobs")} />}
    </div>
  );
}

function ListEditor({ def }: { def: ListDef }) {
  const { currentStation } = useStations();
  const { data, setData, loading } = useCloudKV<WebContent>(
    WEB_KEY,
    currentStation?.id,
    {},
  );
  const page = useStationPage();
  const { staff } = useStaff();
  const rows = rowsOf(data, def.key);
  const [form, setForm] = useState<Record<string, unknown> | null>(null);
  const [gone, setGone] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  useEffect(() => {
    setForm(null);
    setGone(null);
  }, [currentStation?.id]);

  const put = (next: Row[]) =>
    setData((d) => ({ ...(d || {}), [def.key]: next }));
  const open = (r?: Row) =>
    setForm(
      r
        ? { ...r }
        : Object.fromEntries(
            def.fields.map((f) => [
              f.key,
              f.start ?? (f.kind === "date" ? todayLocalISO() : ""),
            ]),
          ),
    );
  const save = () => {
    if (!form) return;
    const wrong = missing(def, form);
    if (wrong) return toastError(wrong);
    const row: Row = {
      ...form,
      id: String(form.id || crypto.randomUUID()),
      createdAt: String(form.createdAt || new Date().toISOString()),
    };
    if (def.key === "blog") {
      row.slug = webSlug(String(row.title));
      row.excerpt = shortText(String(row.body));
    }
    put(
      form.id
        ? rows.map((r) => (r.id === row.id ? row : r))
        : def.key === "blog"
          ? [row, ...rows]
          : [...rows, row],
    );
    setForm(null);
    toastSuccess("Saved. Put it online when you are ready.");
  };
  const move = (i: number, by: number) => {
    const next = [...rows];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    put(next);
  };
  const seen = rows.filter(def.shown);
  const switchedOn = page.config.sections.includes(def.section);
  const publish = async () => {
    setBusy(true);
    const ok = await page.publish(
      switchedOn ? {} : { sections: [...page.config.sections, def.section] },
    );
    setBusy(false);
    if (ok) toastSuccess("It is on your page now.");
    else
      toastError(
        "It could not be put online. Check your connection and retry.",
      );
  };
  const addable = useMemo(
    () =>
      def.key === "team"
        ? staff.filter(
            (s) =>
              s.status !== "suspended" &&
              !rows.some(
                (r) =>
                  String(r.name).trim().toLowerCase() === s.name.toLowerCase(),
              ),
          )
        : [],
    [def.key, staff, rows],
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-700 dark:text-gray-200">{def.about}</p>

      {!page.loading && rows.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-sm dark:border-gray-700 dark:bg-gray-800"
        >
          <span className="min-w-0 flex-1 text-gray-800 dark:text-gray-100">
            {!page.online
              ? "Your page is not online yet."
              : !switchedOn
                ? `“${def.title}” is switched off on your page.`
                : page.waiting
                  ? "There are changes that visitors cannot see yet."
                  : "Visitors see what is in this list."}
            {seen.length > def.limit &&
              ` Only the first ${def.limit} are shown.`}
          </span>
          {page.online && (
            <a
              className="btn btn-outline"
              href={miniSiteUrl(page.liveSlug)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={16} /> Open the page
            </a>
          )}
          {(!page.online || !switchedOn || page.waiting) && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void publish()}
            >
              <Globe size={16} />
              {busy
                ? "One moment…"
                : page.online && !switchedOn
                  ? "Show it on the page"
                  : "Put online"}
            </button>
          )}
        </div>
      )}

      {!form && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={loading}
            onClick={() => open()}
          >
            <Plus size={16} /> Add {/^[aeiou]/.test(def.one) ? "an" : "a"}{" "}
            {def.one}
          </button>
          {def.key === "portfolio" && (
            <SeveralPictures
              onDone={(urls) => {
                put([
                  ...rows,
                  ...urls.map((imageUrl) => ({
                    id: crypto.randomUUID(),
                    createdAt: new Date().toISOString(),
                    imageUrl,
                    projectName: "",
                  })),
                ]);
                toastSuccess(
                  `${urls.length} ${urls.length === 1 ? "picture" : "pictures"} added. Put them online when you are ready.`,
                );
              }}
            />
          )}
          {addable.length > 0 && (
            <select
              className={`${inputClass} w-auto`}
              aria-label="Add somebody from your staff"
              value=""
              onChange={(e) => {
                const s = addable.find((x) => x.key === e.target.value);
                if (s) setForm({ name: s.name, role: s.role, bio: "" });
              }}
            >
              <option value="">Add somebody from your staff…</option>
              {addable.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {form && (
        <form
          className="grid gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2 dark:border-gray-700 dark:bg-gray-800"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {def.fields.map((f) => {
            const value = String(form[f.key] ?? "");
            const set = (v: string | number) =>
              setForm((x) => ({ ...x, [f.key]: v }));
            if (f.kind === "video")
              return (
                <div key={f.key} className="sm:col-span-2">
                  <VideoField
                    label={f.label}
                    value={value}
                    slug={page.config.slug}
                    onChange={set}
                  />
                </div>
              );
            if (f.kind === "picture")
              return (
                <div key={f.key} className="sm:col-span-2">
                  <PictureField label={f.label} value={value} onChange={set} />
                </div>
              );
            return (
              <Field
                key={f.key}
                label={f.label}
                hint={f.hint}
                className={f.kind === "long" ? "sm:col-span-2" : ""}
              >
                {f.kind === "long" ? (
                  <textarea
                    className={inputClass}
                    rows={4}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                  />
                ) : f.kind === "stars" ? (
                  <select
                    className={inputClass}
                    value={value}
                    onChange={(e) => set(Number(e.target.value))}
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {"★".repeat(n)}
                      </option>
                    ))}
                  </select>
                ) : f.kind === "choice" ? (
                  <select
                    className={inputClass}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                  >
                    {f.options!.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={inputClass}
                    type={f.kind === "date" ? "date" : "text"}
                    value={f.kind === "date" ? value.slice(0, 10) : value}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
              </Field>
            );
          })}
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" className="btn btn-primary">
              Save
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!loading && !rows.length && !form && <Empty>Nothing here yet.</Empty>}
      <ul className="space-y-2">
        {rows.map((r, i) => {
          const pic = pictureOf(r);
          return (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800"
            >
              {pic && (
                <button
                  type="button"
                  aria-label={`Look at ${def.name(r)}`}
                  className="cursor-zoom-in"
                  onClick={() => setViewing(i)}
                >
                  <img
                    src={pic}
                    alt=""
                    loading="lazy"
                    className={`rounded-lg object-cover ${def.key === "portfolio" ? "h-20 w-28" : "h-12 w-12"}`}
                  />
                </button>
              )}
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-gray-900 dark:text-white">
                  {def.name(r)}
                </p>
                <p className="line-clamp-2 break-words text-sm text-gray-600 dark:text-gray-300">
                  {def.line(r)}
                </p>
              </div>
              <div className="flex gap-1">
                <Small
                  label={`Move ${def.name(r)} up`}
                  off={!i}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={16} />
                </Small>
                <Small
                  label={`Move ${def.name(r)} down`}
                  off={i === rows.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={16} />
                </Small>
                <Small label={`Change ${def.name(r)}`} onClick={() => open(r)}>
                  <Pencil size={16} />
                </Small>
                <Small
                  label={`Delete ${def.name(r)}`}
                  onClick={() => setGone(r)}
                >
                  <Trash2 size={16} />
                </Small>
              </div>
            </li>
          );
        })}
      </ul>
      {viewing !== null && rows[viewing] && (
        <PictureViewer
          pictures={rows
            .filter((r) => pictureOf(r))
            .map((r) => ({ url: pictureOf(r), caption: def.name(r) }))}
          start={rows
            .filter((r) => pictureOf(r))
            .findIndex((r) => r.id === rows[viewing].id)}
          onClose={() => setViewing(null)}
        />
      )}
      {gone && (
        <Ask
          title={`Delete this ${def.one}?`}
          yes="Delete"
          onNo={() => setGone(null)}
          onYes={() => {
            put(rows.filter((r) => r.id !== gone.id));
            if (def.key === "videos")
              void removeStoredVideo(String(gone.url || ""));
            setGone(null);
          }}
        >
          {def.name(gone)}. It stays on your page until you put the change
          online.
        </Ask>
      )}
    </div>
  );
}

const pictureOf = (r: Row) =>
  String(
    r.imageUrl ||
      r.photoUrl ||
      r.posterUrl ||
      playerOf(String(r.url || ""))?.poster ||
      "",
  );

/** Many pictures from the phone in one go. */
function SeveralPictures({ onDone }: { onDone: (urls: string[]) => void }) {
  const { user } = useAuth();
  const file = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState("");
  const add = async (files: File[]) => {
    if (!files.length) return;
    if (!user?.id) return toastError("Sign in to add pictures.");
    const urls: string[] = [];
    let failed = "";
    for (const [i, f] of files.entries()) {
      setStep(`${i + 1} of ${files.length}`);
      try {
        urls.push(await uploadPublicPicture(f, user.id));
      } catch (e) {
        failed = `${f.name}: ${e instanceof Error ? e.message : "not uploaded"}`;
      }
    }
    setStep("");
    if (file.current) file.current.value = "";
    if (urls.length) onDone(urls);
    if (failed) toastError(failed);
  };
  return (
    <>
      <button
        type="button"
        className="btn btn-outline"
        disabled={!!step}
        onClick={() => file.current?.click()}
      >
        <ImageIcon size={16} />
        {step ? `Uploading ${step}` : "Add several pictures"}
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        multiple
        data-intake="off"
        aria-label="Several pictures"
        className="hidden"
        onChange={(e) => void add([...(e.target.files || [])])}
      />
    </>
  );
}

function Small({
  label,
  off,
  onClick,
  children,
}: {
  label: string;
  off?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={off}
      onClick={onClick}
      className="rounded-lg border border-gray-200 p-2 text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
    >
      {children}
    </button>
  );
}

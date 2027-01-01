/** The lists behind the station's public page: news, team, reviews and so on. */
import { todayLocalISO } from "@/react-app/lib/dates";
import { playerOf } from "@/react-app/lib/promo-video";
import type { MiniSiteSectionKey } from "@/react-app/lib/mini-site-service";

export const WEB_KEY = "web_studio_content";
export type Row = { id: string; createdAt?: string } & Record<string, unknown>;
export type WebContent = Partial<Record<ListKey, Row[]>>;
export type ListKey =
  | "blog"
  | "team"
  | "testimonials"
  | "faqs"
  | "portfolio"
  | "jobs"
  | "videos"
  | "offers";

export interface FieldDef {
  key: string;
  label: string;
  kind?: "long" | "picture" | "video" | "date" | "stars" | "choice";
  options?: Array<[string, string]>;
  need?: boolean;
  hint?: string;
  start?: string | number;
  /** Whether a value can be used. Returns what is wrong with it. */
  wrong?: (v: string) => string | null;
}
export interface ListDef {
  key: ListKey;
  /** Which part of the page shows it. */
  section: MiniSiteSectionKey;
  title: string;
  one: string;
  about: string;
  fields: FieldDef[];
  /** What the list shows for one entry. */
  name: (r: Row) => string;
  line: (r: Row) => string;
  /** Whether visitors get to see it. */
  shown: (r: Row) => boolean;
  limit: number;
}
const t = (v: unknown) => String(v ?? "").trim();

export const LISTS: ListDef[] = [
  {
    key: "videos",
    section: "videos",
    title: "Videos",
    one: "video",
    about:
      "Promotional videos: a tour of the station, an offer, how the car wash works. Visitors tap to play, so the page stays quick.",
    fields: [
      {
        key: "url",
        label: "Video",
        kind: "video",
        need: true,
        wrong: (v) =>
          playerOf(v)
            ? null
            : "This link cannot be played. Use the full link of a YouTube, Vimeo, TikTok or Facebook video, or of an MP4 file.",
      },
      { key: "title", label: "Title", need: true },
      { key: "text", label: "A few words", kind: "long" },
      {
        key: "posterUrl",
        label: "Picture before it plays",
        kind: "picture",
      },
      {
        key: "top",
        label: "Place",
        kind: "choice",
        options: [
          ["no", "With the other videos"],
          ["yes", "At the top of the page"],
        ],
        start: "no",
      },
      {
        key: "until",
        label: "Show until",
        kind: "date",
        hint: "Empty: for always.",
        start: "",
      },
      {
        key: "status",
        label: "Show on the page",
        kind: "choice",
        options: [
          ["published", "Yes"],
          ["draft", "Not yet, keep as a draft"],
        ],
        start: "published",
      },
    ],
    name: (r) => t(r.title) || "Video",
    line: (r) =>
      [
        r.status === "draft" ? "Draft" : "",
        t(r.until) && t(r.until) < todayLocalISO() ? "Ended" : "",
        r.top === "yes" ? "At the top" : "",
        playerOf(t(r.url))?.site || "Uploaded here",
      ]
        .filter(Boolean)
        .join(", "),
    shown: (r) =>
      r.status !== "draft" && (!t(r.until) || t(r.until) >= todayLocalISO()),
    limit: 12,
  },
  {
    key: "offers",
    section: "offers",
    title: "Offers",
    one: "offer",
    about:
      "Special prices and actions. Running promotions from Customers are shown here too, by themselves.",
    fields: [
      { key: "title", label: "Offer", need: true },
      {
        key: "price",
        label: "Price or saving",
        hint: "Such as “KSh 300 off”.",
      },
      { key: "text", label: "Details", kind: "long" },
      { key: "imageUrl", label: "Picture or poster", kind: "picture" },
      { key: "from", label: "From", kind: "date", start: "" },
      {
        key: "until",
        label: "Until",
        kind: "date",
        hint: "It leaves the page after this day.",
        start: "",
      },
    ],
    name: (r) => t(r.title),
    line: (r) =>
      [
        t(r.until) && t(r.until) < todayLocalISO() ? "Ended" : "",
        t(r.price),
        t(r.until) ? `until ${t(r.until)}` : "",
      ]
        .filter(Boolean)
        .join(", "),
    shown: (r) => !t(r.until) || t(r.until) >= todayLocalISO(),
    limit: 12,
  },
  {
    key: "blog",
    section: "blog",
    title: "News",
    one: "news item",
    about: "Offers, new services, price changes or opening times.",
    fields: [
      { key: "title", label: "Title", need: true },
      {
        key: "body",
        label: "Text",
        kind: "long",
        need: true,
        hint: "The first lines are shown; the reader opens the rest.",
      },
      { key: "imageUrl", label: "Picture", kind: "picture" },
      { key: "publishedAt", label: "Date", kind: "date" },
      { key: "author", label: "Written by" },
      {
        key: "status",
        label: "Show on the page",
        kind: "choice",
        options: [
          ["published", "Yes"],
          ["draft", "Not yet, keep as a draft"],
        ],
        start: "published",
      },
    ],
    name: (r) => t(r.title),
    line: (r) =>
      [
        r.status === "published" ? "" : "Draft",
        t(r.publishedAt).slice(0, 10),
        t(r.author),
      ]
        .filter(Boolean)
        .join(" · "),
    shown: (r) => r.status === "published",
    limit: 20,
  },
  {
    key: "team",
    section: "team",
    title: "Team",
    one: "person",
    about: "Ask each person before you show their name or picture.",
    fields: [
      { key: "name", label: "Name", need: true },
      { key: "role", label: "Role" },
      { key: "bio", label: "A few words", kind: "long" },
      { key: "photoUrl", label: "Photo", kind: "picture" },
    ],
    name: (r) => t(r.name),
    line: (r) => t(r.role),
    shown: () => true,
    limit: 24,
  },
  {
    key: "testimonials",
    section: "testimonials",
    title: "Reviews",
    one: "review",
    about: "Words that a real customer said, with their permission.",
    fields: [
      { key: "author", label: "Customer", need: true },
      { key: "company", label: "Company" },
      { key: "quote", label: "What they said", kind: "long", need: true },
      { key: "rating", label: "Stars", kind: "stars", start: 5 },
    ],
    name: (r) => t(r.author),
    line: (r) => `${"★".repeat(Number(r.rating) || 0)} ${t(r.quote)}`.trim(),
    shown: () => true,
    limit: 24,
  },
  {
    key: "faqs",
    section: "faqs",
    title: "Questions",
    one: "question",
    about: "What customers ask, with your answers.",
    fields: [
      { key: "question", label: "Question", need: true },
      { key: "answer", label: "Answer", kind: "long", need: true },
    ],
    name: (r) => t(r.question),
    line: (r) => t(r.answer),
    shown: () => true,
    limit: 30,
  },
  {
    key: "portfolio",
    section: "gallery",
    title: "Pictures",
    one: "picture",
    about: "The forecourt, the shop, the car wash.",
    fields: [
      { key: "imageUrl", label: "Picture", kind: "picture", need: true },
      { key: "projectName", label: "Caption" },
      {
        key: "category",
        label: "Album",
        hint: "Such as Forecourt, Shop or Car wash. Visitors can choose one.",
      },
    ],
    name: (r) => t(r.projectName) || "Picture",
    line: (r) => t(r.category),
    shown: (r) => !!t(r.imageUrl),
    limit: 60,
  },
  {
    key: "jobs",
    section: "careers",
    title: "Jobs",
    one: "job",
    about: "Open jobs. Close a job when it is filled.",
    fields: [
      { key: "title", label: "Job", need: true },
      { key: "location", label: "Place" },
      {
        key: "type",
        label: "Kind",
        kind: "choice",
        options: ["Full-time", "Part-time", "Casual", "Attachment"].map((x) => [
          x,
          x,
        ]),
        start: "Full-time",
      },
      { key: "description", label: "What the work is", kind: "long" },
      {
        key: "status",
        label: "State",
        kind: "choice",
        options: [
          ["open", "Open"],
          ["closed", "Closed"],
        ],
        start: "open",
      },
    ],
    name: (r) => t(r.title),
    line: (r) =>
      [r.status === "closed" ? "Closed" : "Open", t(r.type), t(r.location)]
        .filter(Boolean)
        .join(" · "),
    shown: (r) => r.status !== "closed",
    limit: 20,
  },
];

export const rowsOf = (c: WebContent | null | undefined, k: ListKey): Row[] =>
  Array.isArray(c?.[k]) ? (c![k] as Row[]).filter((r) => r && r.id) : [];

/** What is wrong with an entry, in words, or nothing. */
export function missing(
  def: ListDef,
  r: Record<string, unknown>,
): string | null {
  const f = def.fields.find((x) => x.need && !t(r[x.key]));
  if (f) return `${f.label} is missing.`;
  for (const x of def.fields) {
    const wrong = t(r[x.key]) && x.wrong?.(t(r[x.key]));
    if (wrong) return wrong;
  }
  return null;
}

export const webSlug = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

/** The first sentence or two of a longer text. */
export function shortText(s: string, max = 160): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length <= max
    ? one
    : `${one.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

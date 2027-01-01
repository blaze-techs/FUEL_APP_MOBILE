/**
 * Mounted once. Knows the linked names of the station that is open, and looks
 * at names while they are typed anywhere in the app: a known name is written
 * the known way, and one that is a letter off is asked about.
 *
 * Which field holds which kind of name is read from its label. A field says it
 * itself with data-names="customer", or stays out with data-names="off".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { SpellCheck, X } from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useNames } from "@/react-app/hooks/useNames";
import {
  checkTyped,
  KIND_LABELS,
  pairKey,
  setNamesWaiting,
  takeLinks,
  type NameKind,
  type NameLink,
} from "@/react-app/lib/names";

const NOT_A_NAME =
  /search|find|filter|phone|e-?mail|number of|\bno\.?$|\bnumber\b|\bpin\b|address|amount|limit|price|date|time|note|code|message|password|user ?name|file|title|reason/i;
const LABELS: Array<[RegExp, NameKind]> = [
  [/driver/i, "driver"],
  [/vehicle|truck|number ?plate|\bplate\b|registration|\breg\b/i, "vehicle"],
  [/supplier|vendor|paid to|depot/i, "supplier"],
  [/customer|client|delivered to|sold to|bill(ed)? to/i, "customer"],
  [/employee|worker|attendant/i, "staff"],
  [/category/i, "category"],
];

/** The kind of name a field holds, or null. */
export function kindOfField(el: HTMLInputElement): NameKind | null {
  const said = el.closest("[data-names]")?.getAttribute("data-names");
  if (said) return said in KIND_LABELS ? (said as NameKind) : null;
  if (!["text", ""].includes(el.type) || el.readOnly || el.disabled)
    return null;
  const label = [
    el.getAttribute("aria-label"),
    el.labels?.[0]?.querySelector("span")?.textContent ||
      el.labels?.[0]?.textContent,
  ]
    .filter(Boolean)
    .join(" ");
  const words = (label || el.placeholder || "").trim();
  if (!words || words.length > 60) return null;
  const kind = LABELS.find(([r]) => r.test(words))?.[1] ?? null;
  // "Vehicle registration number" is a name; "Customer number" is not.
  return NOT_A_NAME.test(words) && kind !== "vehicle" ? null : kind;
}

/** Types into a field the way a person does, so that React hears it. */
export function typeInto(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

interface Hint {
  el: HTMLInputElement;
  kind: NameKind;
  typed: string;
  name: string;
  done: boolean;
}

export default function NameCare() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const names = useNames();
  const { data: accounts } = useCloudKV<
    Array<{ id: string; customerName?: string; otherNames?: string[] }>
  >("credit_accounts", stationId, []);

  const links = useMemo<NameLink[]>(
    () => [
      ...names.book.links,
      // Spellings that were linked on a customer's account.
      ...(Array.isArray(accounts) ? accounts : [])
        .filter((a) => a?.customerName && a.otherNames?.length)
        .map((a) => ({
          id: `account-${a.id}`,
          kind: "customer" as const,
          name: a.customerName!,
          others: a.otherNames!,
          at: "",
        })),
    ],
    [names.book.links, accounts],
  );
  useEffect(() => void takeLinks(links), [links]);

  const found = names.groups.length;
  useEffect(() => {
    if (names.seen) setNamesWaiting(found);
    return () => setNamesWaiting(0);
  }, [found, names.seen]);

  const known = useMemo(() => {
    const by = {} as Record<NameKind, string[]>;
    // The most used spelling first, so that it is the one that is offered.
    for (const s of [...(names.seen || [])].sort(
      (a, b) =>
        Number(!!b.places.own) - Number(!!a.places.own) || b.times - a.times,
    ))
      (by[s.kind] ??= []).push(s.name);
    return by;
  }, [names.seen]);

  const [hint, setHint] = useState<Hint | null>(null);
  const now = useRef({ known, book: names.book });
  now.current = { known, book: names.book };
  // What was taken back is not corrected a second time.
  const left = useRef(new Set<string>());

  useEffect(() => {
    const look = (el: EventTarget | null, ask: boolean) => {
      if (!(el instanceof HTMLInputElement)) return;
      const { known: k, book } = now.current;
      if (book.correct === false) return;
      const typed = el.value.trim();
      if (typed.length < 2) return;
      const kind = kindOfField(el);
      if (!kind || left.current.has(`${kind}|${typed}`)) return;
      const list = k[kind] || [];
      // Exactly as it is written somewhere else. The names page joins those.
      const { same, maybe } = checkTyped(kind, typed, list, book.apart);
      if (same && same !== typed) {
        typeInto(el, same);
        setHint({ el, kind, typed, name: same, done: true });
      } else if (maybe && ask)
        setHint({ el, kind, typed, name: maybe, done: false });
    };
    const out = (e: FocusEvent) => look(e.target, true);
    const enter = (e: KeyboardEvent) =>
      e.key === "Enter" && look(e.target, false);
    document.addEventListener("focusout", out, true);
    document.addEventListener("keydown", enter, true);
    return () => {
      document.removeEventListener("focusout", out, true);
      document.removeEventListener("keydown", enter, true);
    };
  }, []);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), hint.done ? 7_000 : 20_000);
    return () => clearTimeout(t);
  }, [hint]);

  if (!hint) return null;
  const { el, kind, typed, name, done } = hint;
  const button =
    "min-h-10 rounded-lg px-3 text-sm font-semibold underline-offset-2 hover:underline";
  return (
    <div
      role="status"
      data-names="off"
      className="fixed bottom-24 left-3 right-3 z-[120] mx-auto flex max-w-md flex-wrap items-center gap-x-2 rounded-xl border border-gray-300 bg-white p-3 text-sm text-gray-900 shadow-2xl dark:border-gray-600 dark:bg-gray-800 dark:text-white md:bottom-6"
    >
      <SpellCheck size={18} className="shrink-0 text-emerald-600" />
      <span className="min-w-0 flex-1 basis-40 break-words">
        {done ? (
          <>
            Written as <b>{name}</b>, like before.
          </>
        ) : (
          <>
            {KIND_LABELS[kind][0]} <b>{typed}</b>: do you mean <b>{name}</b>?
          </>
        )}
      </span>
      {done ? (
        <button
          type="button"
          className={button}
          onClick={() => {
            left.current.add(`${kind}|${typed}`);
            if (el.isConnected) typeInto(el, typed);
            setHint(null);
          }}
        >
          Keep mine
        </button>
      ) : (
        <>
          <button
            type="button"
            className={button}
            onClick={() => {
              if (el.isConnected && el.value.trim() === typed)
                typeInto(el, name);
              setHint(null);
            }}
          >
            Yes
          </button>
          <button
            type="button"
            className={button}
            onClick={() => {
              left.current.add(`${kind}|${typed}`);
              names.addApart(pairKey(kind, typed, name));
              setHint(null);
            }}
          >
            No, another
          </button>
        </>
      )}
      <button
        type="button"
        aria-label="Close"
        className="flex h-10 w-10 items-center justify-center"
        onClick={() => setHint(null)}
      >
        <X size={16} />
      </button>
    </div>
  );
}

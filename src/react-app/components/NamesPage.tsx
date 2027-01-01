/**
 * Names and spelling: what is written in several ways, and making it one in
 * all records. Every correction can be taken back.
 */
import { useMemo, useState } from "react";
import { Check, Search, SpellCheck, Undo2 } from "lucide-react";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useNames, type NameFix } from "@/react-app/hooks/useNames";
import {
  groupKey,
  KIND_LABELS,
  type NameGroup,
  type NameKind,
} from "@/react-app/lib/names";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const text = "text-sm text-gray-700 dark:text-gray-200";
const WHY = {
  writing: "",
  letters: "A letter or two differ.",
  order: "The same words in another order.",
  part: "One is the beginning of the other.",
};

const placesOf = (places: Record<string, number>) =>
  Object.entries(places)
    .filter(([p]) => p !== "own")
    .sort((a, b) => b[1] - a[1])
    .map(([p, n]) => `${n} in ${p}`)
    .join(", ");

export default function NamesPage() {
  const names = useNames(true);
  const { seen, groups, fixes, book } = names;
  const [kind, setKind] = useState<NameKind | "">("");
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState<{
    title: string;
    text: string;
    yes: string;
    run: () => Promise<unknown>;
  } | null>(null);
  const shown = groups.filter((g) => !kind || g.kind === kind);
  const sure = shown.filter((g) => g.sure);
  const maybe = shown.filter((g) => !g.sure);
  const counts = useMemo(() => {
    const m = new Map<NameKind, number>();
    for (const g of groups) m.set(g.kind, (m.get(g.kind) || 0) + 1);
    return m;
  }, [groups]);

  const work = async (id: string, run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(id);
    try {
      await run();
    } catch (e) {
      toastError(
        e instanceof Error && e.message
          ? e.message
          : "This was not saved. Check your internet and try again.",
      );
    } finally {
      setBusy("");
    }
  };
  const join = (k: NameKind, list: string[], right: string) =>
    work(`${k}|${right}`, async () => {
      const fix = await names.join(k, list, right);
      toastSuccess(
        fix.records
          ? `${right}: ${fix.records} ${fix.records === 1 ? "place" : "places"} corrected.`
          : `${right} is one name now.`,
      );
    });

  return (
    <div className="space-y-4" data-names="off">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
          <SpellCheck size={20} className="text-emerald-600" /> Names and
          spelling
        </h3>
        <p className={text}>
          One customer, supplier or vehicle written in two ways is counted as
          two. Here they become one, in every record.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Names looked at" value={seen ? seen.length : "…"} />
        <Stat
          label="Written in several ways"
          value={groups.filter((g) => g.sure).length}
          tone={groups.some((g) => g.sure) ? "warn" : "good"}
        />
        <Stat
          label="May be the same"
          value={groups.filter((g) => !g.sure).length}
          tone={groups.some((g) => !g.sure) ? "warn" : "good"}
        />
        <Stat label="Corrected" value={fixes.length} />
      </div>
      <section className={box}>
        <label className={`flex items-start gap-2 ${text}`}>
          <input
            type="checkbox"
            className="mt-1"
            checked={book.correct !== false}
            onChange={(e) => names.setCorrect(e.target.checked)}
          />
          <span>
            <b>Correct names while I type.</b> A known name is written the known
            way. When only a letter differs, you are asked.
          </span>
        </label>
      </section>

      <div className="flex flex-wrap gap-2">
        {(["", ...Object.keys(KIND_LABELS)] as Array<NameKind | "">)
          .filter((k) => !k || counts.get(k))
          .map((k) => (
            <button
              key={k || "all"}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={`min-h-10 rounded-full border px-3 text-sm ${
                kind === k
                  ? "border-amber-500 bg-amber-50 font-semibold text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
                  : "border-gray-300 text-gray-800 dark:border-gray-600 dark:text-gray-200"
              }`}
            >
              {k ? `${KIND_LABELS[k][1]} (${counts.get(k)})` : "All"}
            </button>
          ))}
      </div>

      <section className={`${box} space-y-3`} aria-label="Written differently">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-semibold text-gray-900 dark:text-white">
              The same name, written differently
            </h4>
            <p className={text}>
              Only capitals, spaces, points or &quot;Ltd&quot; differ. The app
              counts these as one already.
            </p>
          </div>
          {sure.length > 1 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!busy}
              onClick={() =>
                setAsk({
                  title: `Correct ${sure.length} names?`,
                  text: "Each is written the way it is used most, in all records. You can take each one back.",
                  yes: "Correct all",
                  run: async () => {
                    let n = 0;
                    for (const g of sure) {
                      await names.join(
                        g.kind,
                        g.names.map((x) => x.name),
                        g.right,
                      );
                      n++;
                    }
                    toastSuccess(`${n} names corrected.`);
                  },
                })
              }
            >
              <Check size={16} /> Correct all {sure.length}
            </button>
          )}
        </div>
        {!seen ? (
          <p className={text}>Looking through the records.</p>
        ) : !sure.length ? (
          <Empty>Every name is written in one way.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {sure.map((g) => (
              <Group
                key={g.id}
                g={g}
                busy={!!busy}
                onJoin={(l, r) => void join(g.kind, l, r)}
              />
            ))}
          </ul>
        )}
      </section>

      <section className={`${box} space-y-3`} aria-label="May be the same">
        <div>
          <h4 className="font-semibold text-gray-900 dark:text-white">
            May be the same
          </h4>
          <p className={text}>
            These look alike, but two people can have names that look alike. You
            decide.
          </p>
        </div>
        {!seen ? null : !maybe.length ? (
          <Empty>No names that look like a spelling mistake.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {maybe.map((g) => (
              <Group
                key={g.id}
                g={g}
                busy={!!busy}
                onJoin={(l, r) => void join(g.kind, l, r)}
                onApart={() => names.keepApart(g)}
              />
            ))}
          </ul>
        )}
      </section>

      <ByHand
        seen={seen || []}
        busy={!!busy}
        onJoin={(k, l, r) => void join(k, l, r)}
      />

      {fixes.length > 0 && (
        <section className={`${box} space-y-2`} aria-label="Corrected">
          <h4 className="font-semibold text-gray-900 dark:text-white">
            Corrected
          </h4>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {fixes.map((f: NameFix) => (
              <li
                key={f.id}
                className="flex flex-wrap items-center gap-3 py-2 text-sm"
              >
                <span className="min-w-0 flex-1 basis-48 break-words text-gray-800 dark:text-gray-100">
                  <b>{f.right}</b>, before also{" "}
                  {f.from.join(", ") || "the same"}
                  <span className="block text-xs text-gray-600 dark:text-gray-300">
                    {KIND_LABELS[f.kind]?.[0]}, {f.records}{" "}
                    {f.records === 1 ? "place" : "places"},{" "}
                    {new Date(f.at).toLocaleDateString("en-GB", {
                      dateStyle: "medium",
                    })}
                  </span>
                </span>
                {f.final ? (
                  <span className="text-xs text-gray-600 dark:text-gray-300">
                    Too many records to take back
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={!!busy}
                    onClick={() =>
                      setAsk({
                        title: `Take back ${f.right}?`,
                        text: `It is written again as before: ${f.from.join(", ")}.`,
                        yes: "Take it back",
                        run: async () => {
                          await names.undo(f);
                          toastSuccess("Taken back.");
                        },
                      })
                    }
                  >
                    <Undo2 size={15} /> Take back
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {ask && (
        <Ask
          title={ask.title}
          yes={ask.yes}
          onNo={() => setAsk(null)}
          onYes={() => {
            const { run } = ask;
            setAsk(null);
            void work("ask", run);
          }}
        >
          {ask.text}
        </Ask>
      )}
    </div>
  );
}

function Group({
  g,
  busy,
  onJoin,
  onApart,
}: {
  g: NameGroup;
  busy: boolean;
  onJoin: (names: string[], right: string) => void;
  onApart?: () => void;
}) {
  const [right, setRight] = useState(g.right);
  const [own, setOwn] = useState<string | null>(null);
  const [out, setOut] = useState<string[]>([]);
  const list = g.names.filter((n) => !out.includes(n.name));
  const written = own?.trim() || right;
  return (
    <li className="space-y-2 py-3">
      <p className="text-xs text-gray-600 dark:text-gray-300">
        {KIND_LABELS[g.kind][0]}
        {WHY[g.why] && `. ${WHY[g.why]}`}
      </p>
      <ul className="space-y-1">
        {g.names.map((n) => (
          <li
            key={n.name}
            className="flex flex-wrap items-center gap-x-3 text-sm"
          >
            <label className="flex min-h-9 items-center gap-2 font-medium text-gray-900 dark:text-white">
              <input
                type="radio"
                name={g.id}
                checked={own === null && right === n.name}
                disabled={out.includes(n.name)}
                onChange={() => {
                  setRight(n.name);
                  setOwn(null);
                }}
              />
              {n.name}
            </label>
            <span className="text-xs text-gray-600 dark:text-gray-300">
              {placesOf(n.places)}
            </span>
            {g.names.length > 2 && (
              <button
                type="button"
                className="min-h-9 text-xs underline"
                onClick={() =>
                  setOut((l) =>
                    l.includes(n.name)
                      ? l.filter((x) => x !== n.name)
                      : [...l, n.name],
                  )
                }
              >
                {out.includes(n.name) ? "Include it" : "Leave it out"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {own !== null && (
        <input
          className={`${inputClass} max-w-sm`}
          aria-label="The right way to write it"
          value={own}
          onChange={(e) => setOwn(e.target.value)}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || list.length < 2}
          onClick={() =>
            onJoin(
              list.map((n) => n.name),
              written,
            )
          }
        >
          {onApart ? "Yes, all are" : "Write all as"} {written}
        </button>
        {onApart && (
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy}
            onClick={onApart}
          >
            No, they are different
          </button>
        )}
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setOwn(own === null ? right : null)}
        >
          {own === null ? "Write it another way" : "Use one of these"}
        </button>
      </div>
    </li>
  );
}

/** Names that do not look alike at all, such as an old and a new name. */
function ByHand({
  seen,
  busy,
  onJoin,
}: {
  seen: Array<{ kind: NameKind; name: string }>;
  busy: boolean;
  onJoin: (kind: NameKind, names: string[], right: string) => void;
}) {
  const [kind, setKind] = useState<NameKind>("customer");
  const [wrong, setWrong] = useState("");
  const [right, setRight] = useState("");
  const list = [
    ...new Set(seen.filter((s) => s.kind === kind).map((s) => s.name)),
  ].sort((a, b) => a.localeCompare(b));
  const same = groupKey(kind, wrong) === groupKey(kind, right);
  return (
    <section className={`${box} space-y-3`} aria-label="By hand">
      <h4 className="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
        <Search size={16} /> Join two names yourself
      </h4>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Kind">
          <select
            className={inputClass}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as NameKind);
              setWrong("");
              setRight("");
            }}
          >
            {(Object.keys(KIND_LABELS) as NameKind[])
              .filter((k) => k !== "product")
              .map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k][1]}
                </option>
              ))}
          </select>
        </Field>
        <Field label="This name">
          <select
            className={inputClass}
            value={wrong}
            onChange={(e) => setWrong(e.target.value)}
          >
            <option value="">Choose</option>
            {list.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </Field>
        <Field label="is the same as">
          <select
            className={inputClass}
            value={right}
            onChange={(e) => setRight(e.target.value)}
          >
            <option value="">Choose</option>
            {list
              .filter((n) => n !== wrong)
              .map((n) => (
                <option key={n}>{n}</option>
              ))}
          </select>
        </Field>
      </div>
      <button
        type="button"
        className="btn btn-outline"
        disabled={busy || !wrong || !right}
        onClick={() => {
          onJoin(kind, [wrong, right], right);
          setWrong("");
        }}
      >
        {right && wrong && !same
          ? `Write ${wrong} as ${right} everywhere`
          : "Make them one"}
      </button>
    </section>
  );
}

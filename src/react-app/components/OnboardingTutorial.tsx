/**
 * Learning the app: short videos with words and a voice, the same lessons on
 * the real screens, and a question after each. Opened by itself at the first
 * visit, and from the help menu at any time.
 */
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  MousePointerClick,
  Play,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { LessonPlayer } from "@/react-app/components/tutorial/LessonPlayer";
import { LiveGuide } from "@/react-app/components/tutorial/LiveGuide";
import { inputClass } from "@/react-app/components/ui/Bits";
import Teleport from "@/react-app/components/ui/Teleport";
import { useFuel } from "@/react-app/context/FuelContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useTutorial } from "@/react-app/context/TutorialContext";
import {
  CHAPTERS,
  chaptersFor,
  type Chapter,
  type Cues,
} from "@/react-app/lib/tutorial/chapters";

const DONE = "fuelpro_tour_done";
const read = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(DONE) || "[]");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

export default function OnboardingTutorial() {
  const {
    active,
    audience,
    guide,
    showGuide,
    startTutorial,
    stopTutorial,
    completeTutorial,
    snoozeTutorial,
  } = useTutorial();
  const { state } = useFuel();
  const { canAccessTab } = usePermissions();
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [done, setDone] = useState(read);
  const [all, setAll] = useState(false);
  const [cues, setCues] = useState<Cues | null>(null);
  const window_ = useRef<HTMLDivElement>(null);
  const phone = useMemo(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 640px)").matches,
    // Looked at again each time it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active],
  );
  // The same tabs as the menus show this person.
  const mine = useMemo(
    () =>
      chaptersFor(
        state.tabConfigurations
          .filter((t) => t.visible !== false && canAccessTab(t.id))
          .map((t) => t.id),
      ),
    [state.tabConfigurations, canAccessTab],
  );

  useEffect(() => {
    if (!active || cues) return;
    let on = true;
    fetch("/tour/cues.json")
      .then((r) => r.json())
      .then((c: Cues) => on && setCues(c))
      .catch(() => on && setCues({}));
    return () => {
      on = false;
    };
  }, [active, cues]);
  useEffect(() => {
    if (!active) return;
    window_.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && stopTutorial();
    window.addEventListener("keydown", key);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = was;
    };
  }, [active, stopTutorial]);

  const finished = (id: string) =>
    setDone((d) => {
      if (d.includes(id)) return d;
      const next = [...d, id];
      try {
        localStorage.setItem(DONE, JSON.stringify(next));
      } catch {
        /* for this time only */
      }
      return next;
    });

  // All lessons after each other on the real screens, or just one.
  const order = all ? mine : mine.filter((c) => c.id === guide);
  const shown = mine.find((c) => c.id === guide);
  if (shown)
    return (
      <LiveGuide
        key={shown.id}
        chapter={shown}
        onStop={() => {
          setAll(false);
          showGuide(null);
        }}
        onEnd={() => {
          finished(shown.id);
          const next = order[order.indexOf(shown) + 1];
          if (next) return showGuide(next.id);
          setAll(false);
          setOpen(null);
          showGuide(null);
          startTutorial(audience);
        }}
      />
    );
  if (!active) return null;

  const q = find.trim().toLowerCase();
  const fits = (c: Chapter) =>
    !q ||
    `${c.title} ${c.about} ${c.steps.map((s) => s.say).join(" ")}`
      .toLowerCase()
      .includes(q);
  const lesson = mine.find((c) => c.id === open);
  const after = lesson && mine[mine.indexOf(lesson) + 1];
  const count = mine.filter((c) => done.includes(c.id)).length;
  const go = (id: string) => {
    setOpen(id);
    window_.current?.scrollTo({ top: 0 });
  };
  return (
    <Teleport>
      <div
        ref={window_}
        role="dialog"
        aria-modal="true"
        aria-label="Learn FuelPro"
        tabIndex={-1}
        className="fixed inset-0 z-[9999] overflow-y-auto bg-gray-100 text-gray-900 outline-none dark:bg-gray-950 dark:text-white"
      >
        <header className="sticky top-0 z-10 border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
            {lesson && (
              <button
                type="button"
                aria-label="All lessons"
                className="btn btn-outline btn-sm !w-auto"
                onClick={() => setOpen(null)}
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-bold">
                {lesson ? lesson.title : "Learn FuelPro"}
              </h2>
              <p className="text-sm text-gray-700 dark:text-gray-300">
                {lesson
                  ? lesson.about
                  : count
                    ? `${count} of ${mine.length} lessons done`
                    : "Short videos, and a guide on your own screens"}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              className="p-2"
              onClick={stopTutorial}
            >
              <X size={22} />
            </button>
          </div>
          <div aria-hidden className="h-1 bg-gray-200 dark:bg-gray-700">
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${(count / Math.max(1, mine.length)) * 100}%` }}
            />
          </div>
        </header>
        <div className="mx-auto max-w-5xl space-y-5 px-4 py-5">
          {lesson ? (
            cues ? (
              <LessonPlayer
                key={lesson.id}
                chapter={lesson}
                full={CHAPTERS.find((c) => c.id === lesson.id)!}
                cues={cues}
                phone={phone}
                next={after?.title}
                onDone={() => finished(lesson.id)}
                onNext={() => after && go(after.id)}
                onGuide={() => showGuide(lesson.id)}
              />
            ) : (
              <p role="status">Loading.</p>
            )
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    go((mine.find((c) => !done.includes(c.id)) || mine[0]).id)
                  }
                >
                  <Play size={16} />{" "}
                  {count && count < mine.length ? "Go on" : "Start watching"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setAll(true);
                    showGuide(mine[0].id);
                  }}
                >
                  <MousePointerClick size={16} /> Guide me through the app
                </button>
                <input
                  type="search"
                  aria-label="Search the lessons"
                  placeholder="What do you want to do?"
                  className={`${inputClass} min-w-[12rem] flex-1`}
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                />
              </div>
              {(["basic", "advanced"] as const).map((level) => {
                const list = mine.filter((c) => c.level === level && fits(c));
                if (!list.length) return null;
                return (
                  <section key={level} aria-label={level}>
                    <h3 className="mb-2 font-semibold">
                      {level === "basic" ? "Every day" : "For owners"}
                    </h3>
                    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {list.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => go(c.id)}
                            className="group block w-full overflow-hidden rounded-xl border border-gray-200 bg-white text-left hover:border-amber-500 dark:border-gray-700 dark:bg-gray-800"
                          >
                            <span className="relative block aspect-video overflow-hidden bg-slate-900">
                              <img
                                src={`/tour/${c.id}-wide.jpg`}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
                              />
                              <span className="absolute inset-0 flex items-center justify-center">
                                <span className="rounded-full bg-amber-400 p-3 text-slate-950">
                                  <Play size={20} />
                                </span>
                              </span>
                              {cues?.[c.id]?.wide && (
                                <span className="absolute bottom-2 right-2 rounded bg-slate-950 px-1.5 py-0.5 text-xs !text-white">
                                  {Math.round(cues[c.id].wide!.length)} s
                                </span>
                              )}
                            </span>
                            <span className="block p-3">
                              <span className="flex items-center gap-1.5 font-semibold">
                                {c.title}
                                {done.includes(c.id) && (
                                  <CheckCircle2
                                    size={16}
                                    aria-label="Done"
                                    className="text-emerald-600"
                                  />
                                )}
                              </span>
                              <span className="block text-sm text-gray-700 dark:text-gray-300">
                                {c.about}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
              {!mine.some(fits) && <p>No lesson is about that.</p>}
              <div className="flex flex-wrap gap-2 border-t border-gray-200 pt-4 dark:border-gray-700">
                <button
                  type="button"
                  className="btn btn-outline btn-sm !w-auto"
                  onClick={snoozeTutorial}
                >
                  <Clock size={14} /> Remind me later
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm !w-auto"
                  onClick={completeTutorial}
                >
                  Do not open this by itself again
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Teleport>
  );
}

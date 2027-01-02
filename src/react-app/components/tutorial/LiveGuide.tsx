/**
 * A lesson on the real screens: it opens each screen, moves a pointer to the
 * thing it talks about, and never presses anything itself.
 */
import {
  ChevronLeft,
  ChevronRight,
  MousePointer2,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import Teleport from "@/react-app/components/ui/Teleport";
import { useVoice } from "@/react-app/components/tutorial/useVoice";
import {
  findOnScreen,
  partOf,
  type Chapter,
} from "@/react-app/lib/tutorial/chapters";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";

const partOnScreen = (words: string, root: ParentNode) => {
  const el = findOnScreen(words, root);
  return el && partOf(el, window.innerHeight);
};

interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function LiveGuide({
  chapter,
  onEnd,
  onStop,
}: {
  chapter: Chapter;
  onEnd: () => void;
  onStop: () => void;
}) {
  const [at, setAt] = useState(0);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [looking, setLooking] = useState(true);
  const [play, setPlay] = useState(true);
  const voice = useVoice();
  const { say, speaking, stop } = voice;
  const step = chapter.steps[at];
  const last = at >= chapter.steps.length - 1;
  const next = useCallback(() => {
    if (last) onEnd();
    else setAt((i) => i + 1);
  }, [last, onEnd]);
  const target = useRef<HTMLElement | null>(null);

  // Open the screen and find the thing. It may still be loading.
  useEffect(() => {
    target.current = null;
    setSpot(null);
    setLooking(true);
    navigateToTab(step.tab, step.sub ? { subTab: step.sub } : undefined);
    say(step.say);
    const began = Date.now();
    let scrolled = false;
    const t = window.setInterval(() => {
      const root = document.querySelector("main") || document.body;
      const old = target.current;
      const el =
        old && old.isConnected
          ? old
          : step.find
            ? partOnScreen(step.find, root)
            : null;
      if (!el) {
        if (Date.now() - began > 6000) setLooking(false);
        return;
      }
      if (el !== old) {
        target.current = el;
        scrolled = false;
      }
      if (!scrolled) {
        scrolled = true;
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      const r = el.getBoundingClientRect();
      setLooking(false);
      setSpot((s) =>
        s &&
        Math.abs(s.x - r.left) < 1 &&
        Math.abs(s.y - r.top) < 1 &&
        Math.abs(s.w - r.width) < 1
          ? s
          : { x: r.left, y: r.top, w: r.width, h: r.height },
      );
    }, 200);
    return () => window.clearInterval(t);
  }, [step, say]);

  // Go on by itself, once it was said.
  useEffect(() => {
    if (!play || looking) return;
    const least = 2500 + step.say.length * 55;
    const began = Date.now();
    const t = window.setInterval(() => {
      if (Date.now() - began > least && !speaking.current) next();
    }, 300);
    return () => window.clearInterval(t);
  }, [play, looking, step, next, speaking]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName))
        return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") setAt((i) => Math.max(0, i - 1));
      else if (e.key === "Escape") onStop();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [next, onStop]);

  // Away from what it talks about.
  const low = spot ? spot.y + spot.h / 2 < window.innerHeight * 0.55 : true;
  return (
    <Teleport>
      <div aria-hidden className="pointer-events-none fixed inset-0 z-[9990]">
        {spot ? (
          <>
            <span
              className="fp-tour-hole absolute rounded-xl"
              style={{
                left: spot.x - 8,
                top: spot.y - 8,
                width: spot.w + 16,
                height: spot.h + 16,
              }}
            />
            <span
              key={at}
              className="fp-tour-hand absolute"
              style={{
                left: Math.min(
                  window.innerWidth - 40,
                  spot.x + Math.min(spot.w * 0.6, 160),
                ),
                top: spot.y + Math.min(spot.h * 0.6, 40),
              }}
            >
              <span className="fp-tour-ring" />
              <MousePointer2
                size={34}
                className="fill-amber-400 text-slate-950"
              />
            </span>
          </>
        ) : (
          <span className="absolute inset-0 bg-black/40" />
        )}
      </div>
      <section
        role="dialog"
        aria-label={`Guide: ${chapter.title}`}
        className={`fixed inset-x-3 z-[9991] mx-auto max-w-md rounded-2xl border border-amber-500 bg-white p-4 shadow-2xl dark:bg-gray-900 ${low ? "bottom-20 md:bottom-6" : "top-20"}`}
      >
        <div className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
          <b className="flex-1 text-gray-900 dark:text-white">
            {chapter.title}
          </b>
          {at + 1} of {chapter.steps.length}
          {voice.can && (
            <button
              type="button"
              aria-label={voice.on ? "Turn the voice off" : "Turn the voice on"}
              className="p-1.5"
              onClick={voice.turn}
            >
              {voice.on ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
          )}
          <button
            type="button"
            aria-label="Stop the guide"
            className="p-1.5"
            onClick={() => {
              stop();
              onStop();
            }}
          >
            <X size={18} />
          </button>
        </div>
        <p
          aria-live="polite"
          className="my-3 text-base text-gray-900 dark:text-white"
        >
          {step.say}
        </p>
        {!looking && !spot && step.find && (
          <p className="mb-3 text-sm text-gray-700 dark:text-gray-200">
            It is not on your screen now. It shows here once you have such
            records.
          </p>
        )}
        <div
          aria-hidden
          className="mb-3 h-1.5 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
        >
          <div
            className="h-full bg-amber-500 transition-all duration-500"
            style={{ width: `${((at + 1) / chapter.steps.length) * 100}%` }}
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-outline btn-sm !w-auto"
            disabled={!at}
            onClick={() => setAt((i) => i - 1)}
          >
            <ChevronLeft size={16} /> Back
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm !w-auto"
            aria-label={play ? "Wait for me" : "Go on by itself"}
            onClick={() => setPlay((p) => !p)}
          >
            {play ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm ml-auto !w-auto"
            onClick={next}
          >
            {last ? "Done" : "Next"} <ChevronRight size={16} />
          </button>
        </div>
      </section>
    </Teleport>
  );
}

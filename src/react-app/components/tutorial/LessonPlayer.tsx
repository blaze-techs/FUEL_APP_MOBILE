/** One lesson as a video, with its words, a voice, and a question at the end. */
import {
  Captions,
  CaptionsOff,
  Maximize,
  MousePointerClick,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useVoice } from "@/react-app/components/tutorial/useVoice";
import {
  stepAt,
  type Chapter,
  type Cues,
} from "@/react-app/lib/tutorial/chapters";

const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const SPEEDS = [0.75, 1, 1.25, 1.5];

export function LessonPlayer({
  chapter,
  full,
  cues,
  phone,
  next,
  onDone,
  onNext,
  onGuide,
}: {
  /** With the steps of this person's menus. */
  chapter: Chapter;
  /** As it was recorded. */
  full: Chapter;
  cues: Cues;
  phone: boolean;
  next?: string;
  onDone: () => void;
  onNext: () => void;
  onGuide: () => void;
}) {
  const shape = phone && cues[full.id]?.phone ? "phone" : "wide";
  const cue = cues[full.id]?.[shape];
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [words, setWords] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [over, setOver] = useState(false);
  const [broken, setBroken] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const voice = useVoice();
  const { say, stop, speaking } = voice;
  const length = cue?.length || 1;
  const at = cue ? stepAt(cue.at, time) : 0;
  const held = useRef(false);
  const said = useRef(-1);

  // The voice says each step once as it begins. When the voice is slower than
  // the picture, the picture waits.
  useEffect(() => {
    if (!playing || said.current === at) return;
    const v = video.current;
    if (said.current >= 0 && at === said.current + 1 && speaking.current && v) {
      held.current = true;
      v.pause();
      const t = window.setInterval(() => {
        if (speaking.current) return;
        window.clearInterval(t);
        held.current = false;
        void v.play().catch(() => {});
      }, 100);
      return () => {
        window.clearInterval(t);
        held.current = false;
      };
    }
    said.current = at;
    say(full.steps[at].say, speed);
  }, [at, playing, say, speaking, full, speed]);

  const go = (step: number) => {
    const v = video.current;
    if (!v || !cue) return;
    said.current = -1;
    setOver(false);
    v.currentTime = cue.at[Math.max(0, Math.min(step, cue.at.length - 1))];
    void v.play().catch(() => {});
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (over) return go(0);
    if (v.paused) void v.play().catch(() => {});
    else {
      v.pause();
      stop();
      said.current = -1;
    }
  };
  // The answers are not always in the same place.
  const answers = useMemo(
    () =>
      full.ask.a
        .map((text, i) => ({ text, right: i === 0 }))
        .sort((a, b) => a.text.localeCompare(b.text)),
    [full],
  );
  if (!cue)
    return <p className="text-sm">This video is not ready. Use the guide.</p>;
  return (
    <div className="space-y-4">
      <div
        ref={frame}
        className={`relative mx-auto overflow-hidden rounded-xl bg-black ${shape === "phone" ? "max-w-[22rem]" : ""}`}
      >
        {broken ? (
          <p className="p-8 text-center text-sm !text-white">
            The video could not be loaded. Check your internet, or press
            &quot;Show me in the app&quot;.
          </p>
        ) : (
          <video
            ref={video}
            key={`${full.id}-${shape}`}
            src={`/tour/${full.id}-${shape}.mp4`}
            poster={`/tour/${full.id}-${shape}.jpg`}
            className="block max-h-[62vh] w-full"
            playsInline
            muted
            autoPlay
            preload="auto"
            aria-label={`Video: ${full.title}`}
            onClick={toggle}
            onPlay={() => {
              setPlaying(true);
              setOver(false);
              if (video.current) video.current.playbackRate = speed;
            }}
            onPause={() => !held.current && setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onEnded={() => {
              setPlaying(false);
              setOver(true);
              said.current = -1;
              onDone();
            }}
            onError={() => setBroken(true)}
          />
        )}
        {words && !broken && (
          <p
            aria-live="off"
            className="bg-slate-950 px-3 py-2 text-center text-sm !text-white sm:text-base"
          >
            {full.steps[at].say}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <input
          type="range"
          aria-label="Place in the video"
          aria-valuetext={`${clock(time)} of ${clock(length)}`}
          min={0}
          max={length}
          step={0.1}
          value={Math.min(time, length)}
          onChange={(e) => {
            const v = video.current;
            if (!v) return;
            said.current = -1;
            stop();
            v.currentTime = Number(e.target.value);
            setTime(v.currentTime);
          }}
          className="w-full accent-amber-500"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-outline btn-sm !w-auto"
            aria-label="Step before"
            onClick={() => go(at - 1)}
          >
            <SkipBack size={16} />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm !w-auto"
            aria-label={over ? "Again" : playing ? "Pause" : "Play"}
            onClick={toggle}
          >
            {over ? (
              <RotateCcw size={16} />
            ) : playing ? (
              <Pause size={16} />
            ) : (
              <Play size={16} />
            )}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm !w-auto"
            aria-label="Next step"
            disabled={at >= cue.at.length - 1}
            onClick={() => go(at + 1)}
          >
            <SkipForward size={16} />
          </button>
          <span className="text-sm tabular-nums text-gray-700 dark:text-gray-200">
            {clock(time)} / {clock(length)}
          </span>
          <span className="ml-auto flex gap-2">
            {voice.can && (
              <button
                type="button"
                className="btn btn-outline btn-sm !w-auto"
                aria-label={
                  voice.on ? "Turn the voice off" : "Turn the voice on"
                }
                onClick={() => {
                  said.current = -1;
                  voice.turn();
                }}
              >
                {voice.on ? <Volume2 size={16} /> : <VolumeX size={16} />}
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline btn-sm !w-auto"
              aria-label={words ? "Hide the words" : "Show the words"}
              onClick={() => setWords((w) => !w)}
            >
              {words ? <Captions size={16} /> : <CaptionsOff size={16} />}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm !w-auto"
              aria-label={`Speed ${speed}`}
              onClick={() => {
                const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
                setSpeed(s);
                if (video.current) video.current.playbackRate = s;
              }}
            >
              {speed}x
            </button>
            {typeof document !== "undefined" && document.fullscreenEnabled && (
              <button
                type="button"
                className="btn btn-outline btn-sm !w-auto"
                aria-label="Whole screen"
                onClick={() =>
                  document.fullscreenElement
                    ? void document.exitFullscreen()
                    : void frame.current?.requestFullscreen().catch(() => {})
                }
              >
                <Maximize size={16} />
              </button>
            )}
          </span>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="Steps">
          <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">
            Step by step
          </h3>
          <ol className="space-y-1">
            {full.steps.map((s, i) => (
              <li key={s.say}>
                <button
                  type="button"
                  aria-current={i === at ? "step" : undefined}
                  onClick={() => go(i)}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm ${i === at ? "bg-amber-100 text-slate-950 dark:bg-amber-400/20 dark:text-white" : "text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800"}`}
                >
                  {i + 1}. {s.say}
                </button>
              </li>
            ))}
          </ol>
        </section>
        <section
          aria-label="Try it"
          className="space-y-3 rounded-xl border border-gray-200 p-4 text-sm dark:border-gray-700"
        >
          {chapter.steps.length > 0 && (
            <button
              type="button"
              className="btn btn-primary w-full"
              onClick={onGuide}
            >
              <MousePointerClick size={16} /> Show me in the app
            </button>
          )}
          <p className="font-semibold text-gray-900 dark:text-white">
            {full.ask.q}
          </p>
          <div className="space-y-2">
            {answers.map((a) => (
              <button
                key={a.text}
                type="button"
                aria-pressed={picked === a.text}
                onClick={() => {
                  setPicked(a.text);
                  if (a.right) onDone();
                }}
                className={`w-full rounded-lg border px-3 py-2 text-left text-gray-900 dark:text-white ${
                  picked && a.right
                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30"
                    : picked === a.text
                      ? "border-red-500 bg-red-50 dark:bg-red-900/30"
                      : "border-gray-300 dark:border-gray-600"
                }`}
              >
                {a.text}
              </button>
            ))}
          </div>
          {picked && (
            <p role="status">
              {answers.find((a) => a.text === picked)?.right
                ? "Right."
                : "Not quite. The right answer is marked."}
            </p>
          )}
          {next && (
            <button
              type="button"
              className="btn btn-outline w-full"
              onClick={onNext}
            >
              Next: {next}
            </button>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * Pictures on the whole screen: next and previous, zoom with buttons, wheel,
 * two fingers or a double tap, and drag while zoomed in.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as Pointer,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Share2,
  X,
} from "lucide-react";
import Teleport from "@/react-app/components/ui/Teleport";

export interface ViewedPicture {
  url: string;
  caption?: string;
}
const MOST = 5;
interface View {
  zoom: number;
  x: number;
  y: number;
}
const WHOLE: View = { zoom: 1, x: 0, y: 0 };

/** The view after zooming, with the point under the finger staying there. */
export function zoomTo(
  v: View,
  zoom: number,
  at: { x: number; y: number },
  size: { w: number; h: number },
): View {
  const z = Math.min(MOST, Math.max(1, zoom));
  if (z === 1) return WHOLE;
  const k = z / v.zoom;
  return keepIn(
    { zoom: z, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k },
    size,
  );
}
/** A picture cannot be dragged off the screen. */
export function keepIn(v: View, size: { w: number; h: number }): View {
  const far = {
    x: ((v.zoom - 1) * size.w) / 2,
    y: ((v.zoom - 1) * size.h) / 2,
  };
  const between = (n: number, most: number) =>
    Math.min(most, Math.max(-most, n)) || 0;
  return { zoom: v.zoom, x: between(v.x, far.x), y: between(v.y, far.y) };
}

const button: React.CSSProperties = {
  background: "rgba(15,23,42,.72)",
  color: "#fff",
};

export default function PictureViewer({
  pictures,
  start,
  onClose,
}: {
  pictures: ViewedPicture[];
  start: number;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const [view, setView] = useState<View>(WHOLE);
  const [moving, setMoving] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const from = useRef({ x: 0, y: 0, view: WHOLE, gap: 0, moved: false });
  const tapped = useRef(0);
  const many = pictures.length > 1;
  const pic = pictures[at];

  const go = useCallback(
    (by: number) => {
      setView(WHOLE);
      setAt((n) => (n + by + pictures.length) % pictures.length);
    },
    [pictures.length],
  );
  const size = () => ({
    w: stage.current?.clientWidth || 1,
    h: stage.current?.clientHeight || 1,
  });
  const middle = (x: number, y: number) => {
    const b = stage.current!.getBoundingClientRect();
    return { x: x - b.left - b.width / 2, y: y - b.top - b.height / 2 };
  };
  const zoom = (by: number, where = { x: 0, y: 0 }) =>
    setView((v) => zoomTo(v, v.zoom * by, where, size()));

  const onClosing = useRef(onClose);
  onClosing.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const scroll = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    close.current?.focus();
    return () => {
      document.body.style.overflow = scroll;
      before?.focus?.();
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClosing.current();
      else if (e.key === "ArrowRight" && many) go(1);
      else if (e.key === "ArrowLeft" && many) go(-1);
      else if (e.key === "+" || e.key === "=") zoom(1.5);
      else if (e.key === "-") zoom(1 / 1.5);
      else if (e.key === "0") setView(WHOLE);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [go, many]);
  // React's own wheel listener may not stop the page from scrolling.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * 0.0022), middle(e.clientX, e.clientY));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const spread = () => {
    const [a, b] = [...fingers.current.values()];
    return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const begin = (moved: boolean) => {
    const [a, b] = [...fingers.current.values()];
    from.current = {
      x: b ? (a.x + b.x) / 2 : (a?.x ?? 0),
      y: b ? (a.y + b.y) / 2 : (a?.y ?? 0),
      view,
      gap: spread(),
      moved,
    };
  };
  const down = (e: Pointer) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setMoving(true);
    begin(fingers.current.size > 1);
  };
  const move = (e: Pointer) => {
    if (!fingers.current.has(e.pointerId)) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const f = from.current;
    if (fingers.current.size >= 2) {
      const gap = spread();
      if (f.gap)
        setView(
          zoomTo(f.view, (f.view.zoom * gap) / f.gap, middle(f.x, f.y), size()),
        );
      return;
    }
    const dx = e.clientX - f.x;
    const dy = e.clientY - f.y;
    if (Math.hypot(dx, dy) > 6) f.moved = true;
    if (f.view.zoom > 1)
      setView(
        keepIn({ ...f.view, x: f.view.x + dx, y: f.view.y + dy }, size()),
      );
    else if (many) setView({ zoom: 1, x: dx, y: 0 });
  };
  const up = (e: Pointer) => {
    if (!fingers.current.delete(e.pointerId)) return;
    const f = from.current;
    if (fingers.current.size) return begin(true);
    setMoving(false);
    const dx = e.clientX - f.x;
    if (f.moved) {
      if (view.zoom === 1) {
        setView(WHOLE);
        if (many && Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
      }
      return;
    }
    const now = Date.now();
    if (now - tapped.current < 320) {
      tapped.current = 0;
      setView((v) =>
        v.zoom > 1
          ? WHOLE
          : zoomTo(v, 2.5, middle(e.clientX, e.clientY), size()),
      );
    } else tapped.current = now;
  };

  if (!pic) return null;
  const look =
    "flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-40";
  const share = async () => {
    try {
      if (navigator.share)
        await navigator.share({ title: pic.caption || "", url: pic.url });
      else await navigator.clipboard.writeText(pic.url);
    } catch {
      /* closed again */
    }
  };
  return (
    <Teleport>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={pic.caption || "Picture"}
        className="fixed inset-0 z-[10000] flex select-none flex-col"
        style={{ background: "#05070c", color: "#fff" }}
      >
        <div className="flex items-center justify-between gap-2 p-2 pt-[max(8px,env(safe-area-inset-top))]">
          <span
            className="min-w-12 px-2 text-sm tabular-nums"
            aria-live="polite"
          >
            {many ? `${at + 1} of ${pictures.length}` : ""}
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              className={look}
              style={button}
              aria-label="Smaller"
              disabled={view.zoom <= 1}
              onClick={() => zoom(1 / 1.5)}
            >
              <Minus size={20} />
            </button>
            <button
              type="button"
              className={look}
              style={button}
              aria-label="Bigger"
              disabled={view.zoom >= MOST}
              onClick={() => zoom(1.5)}
            >
              <Plus size={20} />
            </button>
            <button
              type="button"
              className={look}
              style={button}
              aria-label="Share this picture"
              onClick={() => void share()}
            >
              <Share2 size={18} />
            </button>
            <button
              ref={close}
              type="button"
              className={look}
              style={button}
              aria-label="Close the picture"
              onClick={onClose}
            >
              <X size={20} />
            </button>
          </span>
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <div
            ref={stage}
            className="absolute inset-0 flex items-center justify-center"
            style={{
              touchAction: "none",
              cursor:
                view.zoom > 1 ? (moving ? "grabbing" : "grab") : "zoom-in",
            }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            <img
              key={pic.url}
              src={pic.url}
              alt={pic.caption || `Picture ${at + 1}`}
              draggable={false}
              className="max-h-full max-w-full object-contain"
              style={{
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
                transition: moving ? "none" : "transform .18s ease-out",
              }}
            />
          </div>
          {many && view.zoom === 1 && (
            <>
              <button
                type="button"
                className={`${look} absolute left-2 top-1/2 -translate-y-1/2`}
                style={button}
                aria-label="Previous picture"
                onClick={() => go(-1)}
              >
                <ChevronLeft size={24} />
              </button>
              <button
                type="button"
                className={`${look} absolute right-2 top-1/2 -translate-y-1/2`}
                style={button}
                aria-label="Next picture"
                onClick={() => go(1)}
              >
                <ChevronRight size={24} />
              </button>
            </>
          )}
        </div>
        {(pic.caption || many) && (
          <div className="space-y-2 p-3 pb-[max(12px,env(safe-area-inset-bottom))] text-center">
            {pic.caption && <p className="text-sm">{pic.caption}</p>}
            {many && (
              <div className="flex justify-start gap-1.5 overflow-x-auto sm:justify-center">
                {pictures.map((p, i) => (
                  <button
                    key={`${p.url}-${i}`}
                    type="button"
                    aria-label={`Picture ${i + 1}`}
                    aria-current={i === at || undefined}
                    onClick={() => {
                      setView(WHOLE);
                      setAt(i);
                    }}
                    className="h-12 w-16 shrink-0 overflow-hidden rounded"
                    style={{
                      outline: i === at ? "2px solid #fff" : "none",
                      outlineOffset: -2,
                      opacity: i === at ? 1 : 0.55,
                    }}
                  >
                    <img
                      src={p.url}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Teleport>
  );
}

/** A promotional video. Nothing of it is loaded before somebody taps it. */
import { useEffect, useState } from "react";
import { Loader2, Play } from "lucide-react";
import type { PublishedVideo } from "@/react-app/lib/mini-site-service";
import { playerOf, storedVideoUrl } from "@/react-app/lib/promo-video";

export function PromoVideo({ video }: { video: PublishedVideo }) {
  const player = playerOf(video.url);
  const [on, setOn] = useState(false);
  const [src, setSrc] = useState("");
  const [wrong, setWrong] = useState("");
  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src]);
  if (!player) return null;
  const tall = player.ratio > 1;
  const play = async () => {
    setOn(true);
    if (player.kind !== "stored" || src) return;
    try {
      setSrc(await storedVideoUrl(player.src));
    } catch (e) {
      setWrong((e as Error).message);
      setOn(false);
    }
  };
  const poster = video.posterUrl || player.poster;
  const file = player.kind === "file" ? player.src : src;
  return (
    <figure className="min-w-0">
      <div
        className={`relative overflow-hidden rounded-2xl bg-black ${tall ? "mx-auto max-w-xs" : ""}`}
        style={{ aspectRatio: tall ? "9 / 16" : "16 / 9" }}
      >
        {!on ? (
          <button
            type="button"
            onClick={() => void play()}
            aria-label={`Play: ${video.title}`}
            className="group absolute inset-0 flex h-full w-full items-center justify-center"
          >
            {poster && (
              <img
                src={poster}
                alt=""
                loading="lazy"
                onError={(e) => (e.currentTarget.style.display = "none")}
                className="absolute inset-0 h-full w-full object-cover opacity-80"
              />
            )}
            <span
              className="relative flex h-16 w-16 items-center justify-center rounded-full shadow-lg transition-transform group-hover:scale-105"
              // Written here: the dark theme changes the classes for white.
              style={{ background: "#fff", color: "#0f172a" }}
            >
              <Play size={28} className="ml-1 fill-current" />
            </span>
          </button>
        ) : player.kind === "frame" ? (
          <iframe
            src={player.src}
            title={video.title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute inset-0 h-full w-full border-0"
          />
        ) : file ? (
          <video
            src={file}
            poster={poster}
            controls
            autoPlay
            playsInline
            className="absolute inset-0 h-full w-full"
          />
        ) : (
          <span
            role="status"
            className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white"
          >
            <Loader2 size={18} className="animate-spin" /> Loading the video
          </span>
        )}
      </div>
      <figcaption className="mt-2 text-sm">
        <span className="font-semibold">{video.title}</span>
        {video.text && (
          <span className="mt-0.5 block whitespace-pre-line opacity-80">
            {video.text}
          </span>
        )}
        {wrong && <span className="block text-red-500">{wrong}</span>}
      </figcaption>
    </figure>
  );
}

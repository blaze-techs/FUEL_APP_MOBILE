/** A video for the public page: a link, or a file from this phone. */
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import { PromoVideo } from "@/react-app/components/PromoVideo";
import {
  playerOf,
  uploadVideo,
  VIDEO_LIMIT,
  wrongVideo,
} from "@/react-app/lib/promo-video";
import { toastError } from "@/react-app/lib/toast";

export default function VideoField({
  label,
  value,
  slug,
  onChange,
}: {
  label: string;
  value: string;
  slug: string;
  onChange: (v: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const player = playerOf(value);
  const stored = player?.kind === "stored";
  const pick = async (f?: File) => {
    if (!f) return;
    const wrong = wrongVideo(f);
    if (wrong) return toastError(wrong);
    setBusy(true);
    try {
      onChange(await uploadVideo(f, slug));
    } catch (e) {
      toastError(
        e instanceof Error ? e.message : "The video was not uploaded.",
      );
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2">
        {stored ? (
          <p className="text-sm text-gray-800 dark:text-gray-200">
            Your own video is uploaded.
          </p>
        ) : (
          <Field
            label={`${label}: paste its link`}
            hint="From YouTube, Vimeo, TikTok or Facebook."
          >
            <input
              className={inputClass}
              type="url"
              placeholder="https://"
              value={value}
              onChange={(e) => onChange(e.target.value.trim())}
            />
          </Field>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy}
            onClick={() => file.current?.click()}
          >
            <Upload size={16} />
            {busy
              ? "Uploading the video…"
              : stored
                ? "Choose another"
                : `Or upload one, up to ${VIDEO_LIMIT / 1e6} MB`}
          </button>
          {stored && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => onChange("")}
            >
              Use a link instead
            </button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept="video/mp4,video/webm"
          data-intake="off"
          aria-label={label}
          className="hidden"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
        {value && !player && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            This link cannot be played on the page.
          </p>
        )}
      </div>
      {player && (
        <PromoVideo key={value} video={{ title: "Preview", url: value }} />
      )}
    </div>
  );
}

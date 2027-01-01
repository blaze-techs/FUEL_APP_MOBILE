/**
 * Promotional videos on the public page: a link from YouTube, Vimeo, TikTok or
 * Facebook, or a file that was uploaded here.
 */
import { getSupabaseClient } from "@/supabase/client";

export interface Player {
  kind: "frame" | "file" | "stored";
  src: string;
  poster?: string;
  /** Height for a width of 1. */
  ratio: number;
  site: string;
}
const STORED = "stored:";
const BUCKET = "fuelpro-files";

/** How a video is played, or null when the address is not one. */
export function playerOf(address: string): Player | null {
  const text = address.trim();
  if (text.startsWith(STORED))
    return /^stored:mini-site\/[a-z0-9-]+\/video-[a-z0-9]+\.(mp4|webm)$/.test(
      text,
    )
      ? {
          kind: "stored",
          src: text.slice(STORED.length),
          ratio: 9 / 16,
          site: "",
        }
      : null;
  let u: URL;
  try {
    u = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const part = u.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || /(^|\.)youtube(-nocookie)?\.com$/.test(host)) {
    const short = part[0] === "shorts";
    const id =
      host === "youtu.be"
        ? part[0]
        : ["shorts", "embed", "live"].includes(part[0])
          ? part[1]
          : u.searchParams.get("v");
    if (!id || !/^[\w-]{11}$/.test(id)) return null;
    return {
      kind: "frame",
      src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`,
      poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      ratio: short ? 16 / 9 : 9 / 16,
      site: "YouTube",
    };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = part.find((x) => /^\d{6,12}$/.test(x));
    return id
      ? {
          kind: "frame",
          src: `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`,
          ratio: 9 / 16,
          site: "Vimeo",
        }
      : null;
  }
  if (host === "tiktok.com") {
    const id = part[part.indexOf("video") + 1];
    return part.includes("video") && /^\d{10,25}$/.test(id || "")
      ? {
          kind: "frame",
          src: `https://www.tiktok.com/player/v1/${id}?autoplay=1`,
          ratio: 16 / 9,
          site: "TikTok",
        }
      : null;
  }
  if (host === "facebook.com" || host === "fb.watch")
    return part.length
      ? {
          kind: "frame",
          src: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(u.href)}&show_text=false&autoplay=true`,
          ratio: part[0] === "reel" ? 16 / 9 : 9 / 16,
          site: "Facebook",
        }
      : null;
  if (/\.(mp4|webm)$/i.test(u.pathname) && u.protocol === "https:")
    return { kind: "file", src: u.href, ratio: 9 / 16, site: host };
  return null;
}

/** The most a visitor should have to load over a phone connection. */
export const VIDEO_LIMIT = 40_000_000;

/** What is wrong with a video file, or nothing. */
export function wrongVideo(f: { size: number; type: string; name: string }) {
  if (!/^video\/(mp4|webm)$/.test(f.type) && !/\.(mp4|webm)$/i.test(f.name))
    return "Choose an MP4 or WebM video. Phones can share a video as MP4.";
  if (f.size > VIDEO_LIMIT)
    return `This video is ${Math.round(f.size / 1e6)} MB and the limit is ${VIDEO_LIMIT / 1e6} MB. Put a longer one on YouTube and paste its link here.`;
  return null;
}

/** Puts a video beside the station's page. Visitors can read what is there. */
export async function uploadVideo(file: File, slug: string): Promise<string> {
  const { claimMiniSiteSlug } =
    await import("@/react-app/lib/mini-site-service");
  if (!(await claimMiniSiteSlug(slug)))
    throw new Error("Choose the web address of your page first.");
  const ext = /webm/i.test(file.type || file.name) ? "webm" : "mp4";
  const path = `mini-site/${slug}/video-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await getSupabaseClient()
    .storage.from(BUCKET)
    .upload(path, file, { cacheControl: "86400", contentType: `video/${ext}` });
  if (error)
    throw new Error(
      `The video was not uploaded: ${error.message}. You can also put it on YouTube and paste its link.`,
    );
  return STORED + path;
}

/** The video as the visitor's player can open it. */
export async function storedVideoUrl(path: string): Promise<string> {
  const { readSharedFile } = await import("@/react-app/lib/private-files");
  const blob = await readSharedFile(path);
  if (!blob) throw new Error("The video is not available.");
  return URL.createObjectURL(blob);
}

export async function removeStoredVideo(address: string): Promise<void> {
  if (playerOf(address)?.kind !== "stored") return;
  await getSupabaseClient()
    .storage.from(BUCKET)
    .remove([address.slice(STORED.length)])
    .catch(() => null);
}

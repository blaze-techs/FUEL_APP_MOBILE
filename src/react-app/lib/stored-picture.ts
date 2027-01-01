/**
 * Pictures that were uploaded here and do not open any more.
 *
 * They were saved with a "public" address of a bucket that became private, so
 * every screen with such a picture showed a broken one. Instead of changing
 * each of those screens, a picture that fails is asked for once more in a way
 * that works: visitors through the server, signed-in people with their login.
 */
import { getSupabaseClient } from "@/supabase/client";

const STORED =
  /\/storage\/v1\/object\/(?:public|sign|authenticated)\/(fuelpro-logos|fuelpro-files)\/([^?#]+)/;

export function storedPicture(
  address: string | null | undefined,
): { bucket: string; path: string } | null {
  const m = STORED.exec(address || "");
  if (!m) return null;
  try {
    return { bucket: m[1], path: decodeURIComponent(m[2]) };
  } catch {
    return null;
  }
}

/** Another address for the same picture, or null when there is none. */
export async function secondAddress(
  address: string | null | undefined,
): Promise<string | null> {
  const at = storedPicture(address);
  if (!at) return null;
  if (/^(logos|station-logos)\//.test(at.path))
    return `/api/picture?b=${at.bucket}&p=${encodeURIComponent(at.path)}`;
  // Receipts, permits: only for who is signed in and may read them.
  const { data } = await getSupabaseClient()
    .storage.from(at.bucket)
    .createSignedUrl(at.path, 3600)
    .catch(() => ({ data: null }));
  return data?.signedUrl || null;
}

/** Repairs every uploaded picture on every screen. Called once, at the start. */
export function repairPictures(): void {
  window.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const src = img.getAttribute("src") || "";
      if (!storedPicture(src) || img.dataset.tried === src) return;
      img.dataset.tried = src;
      // The screen's own answer to a broken picture waits for the second try.
      e.stopImmediatePropagation();
      void secondAddress(src).then((second) => {
        // The screen may show another picture by now.
        if (img.getAttribute("src") !== src) return;
        if (second) img.src = second;
        else img.dispatchEvent(new Event("error"));
      });
    },
    true,
  );
}

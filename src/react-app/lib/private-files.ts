/**
 * Files in the private `fuelpro-files` bucket.
 *
 * The bucket was public once, so saved records hold "public" addresses. Those
 * no longer open. Every read has to go through the signed-in user, or through
 * a link that expires.
 */
import { getSupabaseClient } from "@/supabase/client";

const BUCKET = "fuelpro-files";
const MARKER = new RegExp(
  `/storage/v1/object/(?:public|sign|authenticated)/${BUCKET}/([^?#]+)`,
);

/** The file's path, from a saved address or from the path itself. */
export function privateFilePath(address: string | undefined): string | null {
  if (!address) return null;
  const match = MARKER.exec(address);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }
  return /^(https?:|data:|blob:)/i.test(address) ? null : address;
}

/** The file itself. Works for old public addresses, paths and data URLs. */
export async function readPrivateFile(address: string): Promise<Blob> {
  const path = privateFilePath(address);
  if (path) {
    const { data, error } = await getSupabaseClient()
      .storage.from(BUCKET)
      .download(path);
    if (error || !data)
      throw new Error(error?.message || "The file could not be opened");
    return data;
  }
  const res = await fetch(address);
  if (!res.ok) throw new Error(`The file could not be opened (${res.status})`);
  return res.blob();
}

export const SHARE_LINK_DAYS = 7;

/** A link anyone can open until it expires, for sending to someone. */
export async function shareablePrivateLink(
  address: string,
  days = SHARE_LINK_DAYS,
): Promise<string> {
  const path = privateFilePath(address);
  if (!path) return address;
  const { data, error } = await getSupabaseClient()
    .storage.from(BUCKET)
    .createSignedUrl(path, Math.round(days * 86_400));
  if (error || !data?.signedUrl)
    throw new Error(error?.message || "Could not create a link");
  return data.signedUrl;
}

/** Open a file in a new tab. Call it directly from a click. */
export async function openPrivateFile(address: string): Promise<void> {
  // Opened before waiting, or the browser blocks it as a pop-up.
  const tab = window.open("", "_blank");
  try {
    const url = await shareablePrivateLink(address, 1 / 24);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else window.location.href = url;
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** A file that visitors may read without an account. */
export async function readSharedFile(path: string): Promise<Blob | null> {
  const res = await sharedResponse(path);
  return res ? res.blob().catch(() => null) : null;
}

/**
 * A file that visitors without an account may read: the public page of a
 * station and the copy for members with a sign-in name.
 *
 * The bucket became private, and "public" addresses stopped working for these
 * files as well. Its rules still let anyone read them, but only when asked as a
 * visitor, with the app's public key and without a person's own login.
 */
export async function readSharedJson<T>(path: string): Promise<T | null> {
  const res = await sharedResponse(path, `?t=${Date.now()}`);
  return res ? ((await res.json().catch(() => null)) as T | null) : null;
}

async function sharedResponse(
  path: string,
  fresh = "",
): Promise<Response | null> {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const url =
    env?.VITE_SUPABASE_URL || "https://ojjscjwatikixlpshmub.supabase.co";
  const key =
    env?.VITE_SUPABASE_ANON_KEY ||
    "sb_publishable_-uUkeBG1KzESv3O4v90rcw_jY9NxTc4";
  const file = `${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const tries: Array<[string, Record<string, string>]> = [
    [`${url}/storage/v1/object/${file}`, { apikey: key }],
    [`${url}/storage/v1/object/public/${file}`, {}],
  ];
  for (const [address, headers] of tries)
    try {
      const res = await fetch(`${address}${fresh}`, { headers });
      if (res.ok) return res;
    } catch {
      /* the next address */
    }
  return null;
}

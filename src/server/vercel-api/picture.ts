/**
 * GET /api/picture?b=<bucket>&p=<path> leads to a logo or page picture.
 *
 * Older ones are in a bucket that is private now, and their saved addresses do
 * not open any more. Only pictures that were uploaded to be seen by visitors
 * are given out here: never receipts, permits or other files of a station.
 */
import type { IncomingMessage, ServerResponse } from "http";
import { supabaseAdmin } from "./_lib/supabase-admin.js";

const FOLDERS = new Map<string, RegExp>([
  ["fuelpro-logos", /^logos\/[\w-]+\/[\w.-]+$/],
  ["fuelpro-files", /^(logos|station-logos)\/[\w-]+\/[\w.-]+$/],
]);
const PICTURE = /\.(png|jpe?g|webp|gif|svg|avif)$/i;

export function mayShow(bucket: string, path: string): boolean {
  return (
    !!FOLDERS.get(bucket)?.test(path) &&
    PICTURE.test(path) &&
    !path.includes("..")
  );
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const end = (code: number) => {
    res.statusCode = code;
    res.setHeader("Cache-Control", "no-store");
    res.end();
  };
  if (req.method !== "GET" && req.method !== "HEAD") return end(405);
  const url = new URL(req.url || "/", "http://localhost");
  const bucket = url.searchParams.get("b") || "";
  const path = url.searchParams.get("p") || "";
  if (!mayShow(bucket, path)) return end(404);
  if (!supabaseAdmin) return end(503);
  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(path, 2 * 86_400);
  if (error || !data?.signedUrl) return end(404);
  res.statusCode = 302;
  res.setHeader("Location", data.signedUrl);
  // Kept shorter than the address it leads to works.
  res.setHeader("Cache-Control", "public, max-age=43200");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end();
}

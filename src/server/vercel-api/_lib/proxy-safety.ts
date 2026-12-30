/**
 * Guards for the public media proxy (/api/hls-proxy, both hosts).
 *
 * The proxy answers from the app's own origin, so passing an upstream HTML page
 * through unchanged let any link of the form /api/hls-proxy?url=<page> run that
 * page's script as the app, with access to the signed-in user's session. Media
 * never needs to be a document, so nothing leaves here as one.
 */

/** Types a browser will execute or render as a document. */
const ACTIVE_CONTENT = /html|xml|svg|javascript|ecmascript|pdf/i;

export function safeMediaType(contentType: string): string {
  return ACTIVE_CONTENT.test(contentType)
    ? "application/octet-stream"
    : contentType;
}

export const MEDIA_SAFETY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
};

/** Only public http(s) hosts; never this server's own network. */
export function isPublicMediaUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host))
    return false;
  if (host.includes(":"))
    return !/^(::|::1|::ffff:.*|f[cd].*|fe[89ab].*)$/.test(host);
  // URL normalises decimal/hex/octal IPv4 to dotted form before this point.
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return true;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/**
 * Partner pages on Cloudflare Pages: /portal/<token>, and /customer-site/<token>
 * as older links say. Without this the host answered 404, and no partner link
 * ever opened. The token is checked by /api/external-mini-site, not here; see
 * functions/account for why.
 */

const TOKEN_RE = /^[A-Za-z0-9]{10,16}$/;

interface Env {
  ASSETS?: {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  };
}

function tokenFromPath(pathname: string): string | null {
  const raw = pathname
    .replace(/^\/(portal|customer-site)\/?/, "")
    .replace(/\/+$/, "");
  if (!raw || raw.includes("/")) return null;
  const token = decodeURIComponent(raw);
  return TOKEN_RE.test(token) ? token : null;
}

async function serveShell(
  request: Request,
  env: Env,
  status: number,
): Promise<Response> {
  const origin = new URL(request.url).origin;
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache, must-revalidate",
    // Always noindex: this shell can render a customer's private balance.
    "x-robots-tag": "noindex, nofollow",
  };

  if (env?.ASSETS?.fetch) {
    const shell = await env.ASSETS.fetch(new URL("/index.html", origin));
    return new Response(shell.body, { status, headers });
  }

  const upstream = await fetch(`${origin}/index.html`);
  return new Response(upstream.body, { status, headers });
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const token = tokenFromPath(new URL(request.url).pathname);
  return serveShell(request, env, token ? 200 : 404);
};

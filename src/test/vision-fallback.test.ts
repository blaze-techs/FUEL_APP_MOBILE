import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../../api/gemini-ocr";
import { parseReply } from "@/server/vercel-api/_lib/vision-fallback";

const NAMES = [
  "GEMINI_API_KEY",
  "VITE_GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "QWEN_API_KEY",
  "QWEN",
];
const page = { nozzles: [], cash: 5 };
const chat = () =>
  new Response(
    JSON.stringify({
      choices: [
        { message: { content: "```json\n" + JSON.stringify(page) + "\n```" } },
      ],
    }),
  );

async function read(
  env: Record<string, string>,
  answer: (url: string, body: any) => Response,
) {
  for (const [k, v] of Object.entries({
    ...env,
    SUPABASE_URL: "https://s.example",
    SUPABASE_ANON_KEY: "a",
  }))
    vi.stubEnv(k, v);
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).includes("/auth/v1/user")) return new Response("{}");
    const body = JSON.parse(String(init?.body));
    calls.push(`${new URL(url).host} ${body.model ?? "gemini"}`);
    return answer(String(url), body);
  });
  let out = "";
  const res: any = {
    statusCode: 0,
    setHeader() {},
    end: (s: string) => (out = s),
  };
  await handler(
    {
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: { task: "shift_notebook", mimeType: "image/jpeg", data: "AAAA" },
    } as any,
    res,
  );
  return { status: res.statusCode, body: JSON.parse(out), raw: out, calls };
}

describe("photo reader without a Gemini key", () => {
  beforeEach(() => NAMES.forEach((n) => vi.stubEnv(n, "")));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uses OpenRouter with the photo and the same schema", async () => {
    let sent: any;
    const r = await read({ OPENROUTER_API_KEY: "sk-or-x" }, (_u, b) => {
      sent = b;
      return chat();
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ provider: "openrouter", extracted: page });
    expect(sent.messages[1].content[1].image_url.url).toBe(
      "data:image/jpeg;base64,AAAA",
    );
    expect(sent.messages[1].content[0].text).toContain("written_total_sales");
  });
  it("reads with Anthropic", async () => {
    const r = await read(
      { ANTHROPIC_API_KEY: "k" },
      () =>
        new Response(
          JSON.stringify({
            content: [{ type: "text", text: JSON.stringify(page) }],
          }),
        ),
    );
    expect(r.body).toMatchObject({ provider: "anthropic", extracted: page });
  });
  it("goes on to the next service, and never shows a key", async () => {
    const env = {
      OPENROUTER_API_KEY: "sk-or-secret",
      OPENAI_API_KEY: "sk-secret",
    };
    const good = await read(env, (u) =>
      u.includes("openrouter") ? new Response("{}", { status: 401 }) : chat(),
    );
    expect(good.calls).toHaveLength(2);
    expect(good.body.provider).toBe("openai");
    const bad = await read(env, () => new Response("{}", { status: 401 }));
    expect(bad.status).toBe(502);
    expect(bad.body.error).toContain(
      "openrouter google/gemini-3.8-flash: HTTP 401",
    );
    expect(bad.raw).not.toContain("secret");
  });
  it("takes over when Gemini itself fails", async () => {
    const r = await read(
      { GEMINI_API_KEY: "g", OPENROUTER_API_KEY: "o" },
      (u) =>
        u.includes("googleapis") ? new Response("{}", { status: 403 }) : chat(),
    );
    expect(r.body.provider).toBe("openrouter");
  });
  it("sends an OpenRouter key saved as QWEN to OpenRouter", async () => {
    const r = await read({ QWEN_API_KEY: "sk-or-x" }, chat);
    expect(r.calls[0]).toContain("openrouter.ai");
  });
  it("names the keys that work when there is none", async () => {
    const r = await read({}, chat);
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(
      /not configured.*GEMINI_API_KEY.*QWEN_API_KEY/,
    );
    expect(r.calls).toEqual([]);
  });
  it("rejects a reply without JSON", () => {
    expect(() => parseReply("Sorry")).toThrow();
  });
});

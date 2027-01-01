/**
 * Other services that can read a photo when Gemini has no key or fails.
 *
 * Each is used only when its key is set on the server. They get the same
 * instructions and must return the same JSON as Gemini.
 */

export interface VisionRequest {
  mimeType: string;
  data: string;
  prompt: string;
  schema: unknown;
}

export interface VisionResult {
  provider: string;
  model: string;
  extracted: unknown;
}

interface Service {
  provider: string;
  key: string;
  url: string;
  models: string[];
}

/** Names the owner can set in Vercel, best for handwriting first. */
export const VISION_KEYS = [
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "QWEN_API_KEY",
] as const;

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const SYSTEM =
  "You are a precision financial OCR system. Never hallucinate numbers; use null when uncertain.";

const chosen = (name: string, defaults: string[]) => {
  const own = process.env[name];
  return own ? [own, ...defaults.filter((m) => m !== own)] : defaults;
};

export function visionServices(): Service[] {
  const env = process.env;
  const out: Service[] = [];
  const openrouter = (key: string) =>
    out.push({
      provider: "openrouter",
      key,
      url: OPENROUTER_URL,
      models: chosen("OPENROUTER_VISION_MODEL", [
        "google/gemini-3.8-flash",
        "google/gemini-3.6-flash",
      ]),
    });
  const qwen = env.QWEN_API_KEY || env.QWEN || "";
  if (env.OPENROUTER_API_KEY) openrouter(env.OPENROUTER_API_KEY);
  // Older set-ups keep an OpenRouter key under the Qwen name.
  else if (qwen.startsWith("sk-or-")) openrouter(qwen);
  if (env.ANTHROPIC_API_KEY)
    out.push({
      provider: "anthropic",
      key: env.ANTHROPIC_API_KEY,
      url: "https://api.anthropic.com/v1/messages",
      models: chosen("CLAUDE_VISION_MODEL", [
        "claude-sonnet-5-6",
        "claude-sonnet-4-6",
      ]),
    });
  if (env.OPENAI_API_KEY)
    out.push({
      provider: "openai",
      key: env.OPENAI_API_KEY,
      url: "https://api.openai.com/v1/chat/completions",
      models: chosen("OPENAI_VISION_MODEL", ["gpt-6.1-terra", "gpt-6-luna"]),
    });
  if (qwen && !qwen.startsWith("sk-or-"))
    out.push({
      provider: "qwen",
      key: qwen,
      // A workspace key (sk-ws-…) only works on its own workspace address.
      url: `${(env.QWEN_BASE_URL || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1").replace(/\/$/, "")}/chat/completions`,
      models: chosen("QWEN_VISION_MODEL", ["qwen3-vl-plus"]),
    });
  return out;
}

/** The JSON object in a reply, with or without a code fence around it. */
export function parseReply(text: string): unknown {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from < 0 || to <= from) throw new Error("no JSON in the reply");
  return JSON.parse(text.slice(from, to + 1));
}

async function ask(
  s: Service,
  model: string,
  r: VisionRequest,
  jsonMode: boolean,
): Promise<Response> {
  const text = `${r.prompt}\n\nThe JSON must match this schema, with every field present:\n${JSON.stringify(r.schema)}`;
  const signal = AbortSignal.timeout(80_000);
  const plain =
    r.mimeType === "text/plain"
      ? Buffer.from(r.data, "base64").toString("utf8")
      : null;
  if (s.provider === "anthropic")
    return fetch(s.url, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": s.key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        system: SYSTEM,
        messages: [
          {
            role: "user",
            content: [
              plain !== null
                ? { type: "text", text: plain }
                : {
                    type:
                      r.mimeType === "application/pdf" ? "document" : "image",
                    source: {
                      type: "base64",
                      media_type: r.mimeType,
                      data: r.data,
                    },
                  },
              { type: "text", text },
            ],
          },
        ],
      }),
    });
  return fetch(s.url, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${s.key}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text },
            plain !== null
              ? { type: "text", text: plain }
              : {
                  type: "image_url",
                  image_url: { url: `data:${r.mimeType};base64,${r.data}` },
                },
          ],
        },
      ],
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
  });
}

/** Try each configured service. `failures` never contains a key. */
export async function readWithOtherServices(
  r: VisionRequest,
): Promise<{ result: VisionResult | null; failures: string[] }> {
  const failures: string[] = [];
  for (const s of visionServices()) {
    if (r.mimeType === "application/pdf" && s.provider !== "anthropic") {
      failures.push(`${s.provider}: reads photos only, not PDF`);
      continue;
    }
    models: for (const model of s.models)
      for (const jsonMode of s.provider === "anthropic"
        ? [false]
        : [true, false]) {
        try {
          const res = await ask(s, model, r, jsonMode);
          if (!res.ok) {
            failures.push(`${s.provider} ${model}: HTTP ${res.status}`);
            // Wrong key or no credit: another model will not help.
            if ([401, 402, 403].includes(res.status)) break models;
            // Only a refused option is worth asking again without it.
            if (res.status !== 400) break;
            continue;
          }
          const body = (await res.json()) as any;
          const reply =
            s.provider === "anthropic"
              ? (body.content || []).map((p: any) => p.text || "").join("")
              : body.choices?.[0]?.message?.content || "";
          return {
            result: {
              provider: s.provider,
              model,
              extracted: parseReply(reply),
            },
            failures,
          };
        } catch (e) {
          failures.push(`${s.provider} ${model}: ${(e as Error).message}`);
          break;
        }
      }
  }
  return { result: null, failures };
}

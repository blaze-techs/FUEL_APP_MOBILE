/**
 * Keys of the payment companies, typed in the Founder Console. They are locked
 * with AES-256-GCM before they reach the database, with a key that only the
 * server has, and no answer of the server ever holds one.
 */
import crypto from "node:crypto";
import { db, fail, getRecord, listRecords, putRecord } from "./platform.js";

const lockKey = () => {
  const own =
    process.env.FUELPRO_VAULT_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!own) throw fail("The server cannot lock keys yet.", 503);
  return Buffer.from(
    crypto.hkdfSync("sha256", own, "fuelpro-vault", "payment-keys-v1", 32),
  );
};

interface Locked {
  iv: string;
  tag: string;
  text: string;
  /** What may be shown: the ends of the values. */
  hint: Record<string, string>;
  savedBy: string;
  savedAt: string;
}
const idOf = (name: string) => `secret:${name}`;

/** Only the last 4, and nothing at all of a short value. */
export const ending = (v: string) =>
  v.length >= 12 ? `…${v.slice(-4)}` : "set";

export async function saveSecret(
  name: string,
  values: Record<string, string>,
  by: { id: string; email: string },
): Promise<void> {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", lockKey(), iv);
  // Bound to its name: a row copied onto another one does not open.
  c.setAAD(Buffer.from(idOf(name)));
  const text = Buffer.concat([
    c.update(JSON.stringify(values), "utf8"),
    c.final(),
  ]);
  const data: Locked = {
    iv: iv.toString("base64"),
    tag: c.getAuthTag().toString("base64"),
    text: text.toString("base64"),
    hint: Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, ending(v)]),
    ),
    savedBy: by.email,
    savedAt: new Date().toISOString(),
  };
  await putRecord({ id: idOf(name), kind: "secret", data }, by.id);
}

function open(name: string, d: Locked): Record<string, string> | null {
  try {
    const c = crypto.createDecipheriv(
      "aes-256-gcm",
      lockKey(),
      Buffer.from(d.iv, "base64"),
      { authTagLength: 16 },
    );
    c.setAAD(Buffer.from(idOf(name)));
    c.setAuthTag(Buffer.from(d.tag, "base64"));
    return JSON.parse(
      Buffer.concat([
        c.update(Buffer.from(d.text, "base64")),
        c.final(),
      ]).toString("utf8"),
    );
  } catch {
    return null;
  }
}

export async function readSecrets(): Promise<
  Record<
    string,
    {
      values: Record<string, string> | null;
      info: Omit<Locked, "iv" | "tag" | "text">;
    }
  >
> {
  const rows = await listRecords<Locked>("secret", { limit: 50 });
  return Object.fromEntries(
    rows.map((r) => {
      const name = r.id.replace(/^secret:/, "");
      const { hint, savedBy, savedAt } = r.data;
      return [
        name,
        { values: open(name, r.data), info: { hint, savedBy, savedAt } },
      ];
    }),
  );
}

export async function dropSecret(name: string): Promise<boolean> {
  if (!(await getRecord(idOf(name)))) return false;
  const { error } = await db()
    .from("platform_records")
    .delete()
    .eq("id", idOf(name))
    .eq("kind", "secret");
  if (error) throw fail(error.message, 500);
  return true;
}

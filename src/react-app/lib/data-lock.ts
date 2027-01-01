/**
 * A password in front of the parts of the app that can do the most harm.
 *
 * At first it is the password of the owner's own account. The owner can choose
 * another one for staff to use, and can put it in front of more tabs. Only a
 * slow hash of it is saved.
 *
 * This guards the screen of a device somebody left open. Who may read the
 * records at all is decided by the database, from the account.
 */
export const LOCK_KEY = "data_lock";
export interface DataLockBook {
  salt?: string;
  hash?: string;
  rounds?: number;
  /** When the password was last changed. */
  changed?: string;
  /** Other tabs that ask for it. */
  tabs?: string[];
}
/** Tabs that the owner may put behind the password as well. */
export const LOCKABLE: Array<[string, string]> = [
  ["payroll", "Payroll System"],
  ["expenses", "Expenses"],
  ["audit", "Audit Trail"],
  ["reports", "Reports"],
  ["credit", "Credit Management"],
  ["team", "Team Manager"],
  ["integration", "Integration Hub"],
  ["automation", "Automation Engine"],
  ["subscription", "Subscription"],
  ["settings", "Settings"],
];
export const OPEN_MINUTES = 10;
const ROUNDS = 210_000;

const b64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function stretch(password: string, salt: Uint8Array, rounds: number) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return b64(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: salt as BufferSource,
        iterations: rounds,
      },
      key,
      256,
    ),
  );
}

/** What is wrong with a new password, or nothing. */
export function weakPassword(p: string, again: string): string | null {
  if (p.length < 8) return "Use at least 8 characters.";
  if (/^(.)\1*$/.test(p) || /^(12345678|password|fuelpro)/i.test(p))
    return "That is too easy to guess.";
  return p === again ? null : "The two passwords are not the same.";
}

export async function withPassword(
  book: DataLockBook,
  password: string,
): Promise<DataLockBook> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {
    ...book,
    salt: b64(salt),
    hash: await stretch(password, salt, ROUNDS),
    rounds: ROUNDS,
    changed: new Date().toISOString(),
  };
}

export async function isRight(
  book: DataLockBook | null | undefined,
  password: string,
): Promise<boolean> {
  if (!book?.hash || !book.salt || !password) return false;
  return (
    (await stretch(password, unb64(book.salt), book.rounds || ROUNDS)) ===
    book.hash
  );
}

/**
 * Asks the sign-in service whether this is the account's password. The login
 * that the question opens is closed again, and the person's own is not touched.
 */
export async function isAccountPassword(
  email: string,
  password: string,
): Promise<boolean> {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const url =
    env?.VITE_SUPABASE_URL || "https://ojjscjwatikixlpshmub.supabase.co";
  const apikey =
    env?.VITE_SUPABASE_ANON_KEY ||
    "sb_publishable_-uUkeBG1KzESv3O4v90rcw_jY9NxTc4";
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (res.status === 429)
    throw new Error("Too many tries. Wait a few minutes.");
  if (res.status >= 500) throw new Error("The password could not be checked.");
  const login = (await res.json().catch(() => ({}))) as {
    access_token?: string;
  };
  if (!res.ok || !login.access_token) return false;
  void fetch(`${url}/auth/v1/logout?scope=local`, {
    method: "POST",
    headers: { apikey, Authorization: `Bearer ${login.access_token}` },
  }).catch(() => null);
  return true;
}

// ── Open for a while, on this device and until the page is closed ──────────
let openUntil = 0;
let openFor = "";
let tries = 0;
let waitUntil = 0;
const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());

export const isOpen = (who: string, now = Date.now()) =>
  openFor === who && openUntil > now;
export const openUntilTime = () => openUntil;
export function openLock(who: string): void {
  openFor = who;
  openUntil = Date.now() + OPEN_MINUTES * 60_000;
  tries = 0;
  setTimeout(tell, OPEN_MINUTES * 60_000 + 50);
  tell();
}
export function closeLock(): void {
  openUntil = 0;
  tell();
}
export function onLock(f: () => void): () => void {
  heard.add(f);
  return () => void heard.delete(f);
}
/** Seconds to wait after too many wrong tries. */
export const waitSeconds = (now = Date.now()) =>
  Math.max(0, Math.ceil((waitUntil - now) / 1000));
export function wrongTry(now = Date.now()): void {
  tries += 1;
  if (tries >= 5) {
    waitUntil = now + Math.min(15, 2 ** (tries - 5)) * 60_000;
  }
}

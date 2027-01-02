/** Signing in to the Founder Console. Who may open it is checked by the server. */
import { getSupabaseClient } from "@/supabase/client";

const tooMany = (m: string) =>
  /rate limit|only request this after|429/i.test(m)
    ? "Too many emails were sent. Wait a few minutes before trying again."
    : m;

/** With an email, or with a short name that only the server knows the email of. */
export async function signInFounder(
  nameOrEmail: string,
  password: string,
): Promise<{ success: boolean; error?: string }> {
  const wrong = {
    success: false,
    error: "The name or the password is not right.",
  };
  const auth = getSupabaseClient().auth;
  if (nameOrEmail.includes("@")) {
    const { error } = await auth.signInWithPassword({
      email: nameOrEmail,
      password,
    });
    return error ? wrong : { success: true };
  }
  const res = await fetch("/api/platform", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "sign-in", name: nameOrEmail, password }),
  }).catch(() => null);
  const d = await res?.json().catch(() => null);
  if (!d?.session)
    return { success: false, error: d?.error || "There is no connection." };
  const { error } = await auth.setSession(d.session);
  return error ? wrong : { success: true };
}

export async function requestPasswordReset(
  email: string,
): Promise<{ success: boolean; error?: string }> {
  const { error } = await getSupabaseClient().auth.resetPasswordForEmail(
    email,
    { redirectTo: `${window.location.origin}/#/reset-password` },
  );
  return error
    ? { success: false, error: tooMany(error.message) }
    : { success: true };
}

export async function changeFounderPassword(
  password: string,
): Promise<{ success: boolean; error?: string }> {
  if (password.length < 12)
    return { success: false, error: "Use at least 12 letters and numbers." };
  const { error } = await getSupabaseClient().auth.updateUser({ password });
  return error ? { success: false, error: error.message } : { success: true };
}

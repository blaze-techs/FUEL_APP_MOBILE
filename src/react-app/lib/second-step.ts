/**
 * The second step of signing in, kept by Supabase itself: a code from an
 * authenticator app. The server sees in the session whether it was done.
 */
import { getSupabaseClient } from "@/supabase/client";

const mfa = () => getSupabaseClient().auth.mfa;

export async function secondStep(): Promise<{ id: string } | null> {
  const { data, error } = await mfa().listFactors();
  if (error) throw new Error(error.message);
  const f = data.totp.find((x) => x.status === "verified");
  return f ? { id: f.id } : null;
}

/** True when the code is right. The session is then a session of two steps. */
export async function checkCode(code: string): Promise<boolean> {
  const f = await secondStep();
  if (!f) return false;
  const { error } = await mfa().challengeAndVerify({
    factorId: f.id,
    code: code.replace(/\D/g, ""),
  });
  return !error;
}

export async function startSecondStep(): Promise<{
  id: string;
  picture: string;
  secret: string;
}> {
  // One that was begun and never finished is in the way of a new one.
  const { data } = await mfa().listFactors();
  for (const f of data?.all || [])
    if (f.status !== "verified") await mfa().unenroll({ factorId: f.id });
  const r = await mfa().enroll({
    factorType: "totp",
    friendlyName: `FuelPro ${new Date().toISOString().slice(0, 16)}`,
  });
  if (r.error) throw new Error(r.error.message);
  return {
    id: r.data.id,
    picture: r.data.totp.qr_code,
    secret: r.data.totp.secret,
  };
}

export async function finishSecondStep(id: string, code: string) {
  const { error } = await mfa().challengeAndVerify({
    factorId: id,
    code: code.replace(/\D/g, ""),
  });
  if (error) throw new Error("The code is not right. Try the newest one.");
}

export async function stopSecondStep() {
  const f = await secondStep();
  if (!f) return;
  const { error } = await mfa().unenroll({ factorId: f.id });
  if (error) throw new Error(error.message);
}

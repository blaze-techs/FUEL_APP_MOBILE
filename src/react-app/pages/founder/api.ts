import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabaseClient } from "@/supabase/client";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

export class FounderError extends Error {
  constructor(
    message: string,
    public status: number,
    public needCode = false,
  ) {
    super(message);
  }
}

/** Asks for a new code of the second step; true when it was right. */
let askCode: () => Promise<boolean> = async () => false;
export const onCodeNeeded = (f: () => Promise<boolean>) => {
  askCode = f;
};

/** Sends it, and once more after a new code when the server wants one. */
async function send(action: string, body: object): Promise<Response> {
  const res = await post(action, body);
  if (res.status !== 403) return res;
  const d = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { needFresh?: boolean };
  return d.needFresh && (await askCode()) ? post(action, body) : res;
}

async function post(action: string, body: object) {
  const { data } = await getSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new FounderError("Sign in first.", 401);
  return fetch("/api/founder", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ...body, action }),
  });
}

export async function founder<T = Record<string, never>>(
  action: string,
  body: object = {},
): Promise<T> {
  const res = await send(action, body).catch((e) => {
    if (e instanceof FounderError) throw e;
    throw new FounderError("There is no connection to the server.", 0);
  });
  const d = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    needCode?: boolean;
  };
  if (!res.ok || !d.success)
    throw new FounderError(
      d.error || `The server answered ${res.status}.`,
      res.status,
      d.needCode,
    );
  return d as T;
}

export async function founderFile(action: string, body: object, name: string) {
  const res = await send(action, body);
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(d.error || `The server answered ${res.status}.`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** What one page of the console shows, read when it opens. */
export function useFounder<T>(action: string, body?: object) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(true);
  const key = JSON.stringify(body || {});
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    setBusy(true);
    setFailed("");
    try {
      const d = await founder<T>(action, JSON.parse(key));
      if (mine === turn.current) setData(d);
    } catch (e) {
      if (mine === turn.current) setFailed((e as Error).message);
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }, [action, key]);
  useEffect(() => {
    void load();
    return () => {
      turn.current++;
    };
  }, [load]);
  return { data, failed, busy, load };
}

/** Does something, says how it went, and reads the page again. */
export function useDo(after?: () => unknown) {
  const [doing, setDoing] = useState("");
  const run = async (
    name: string,
    work: () => Promise<unknown>,
    said = "",
  ): Promise<boolean> => {
    setDoing(name);
    try {
      await work();
      if (said) toastSuccess(said);
      await after?.();
      return true;
    } catch (e) {
      toastError((e as Error).message);
      return false;
    } finally {
      setDoing("");
    }
  };
  return { doing, run };
}

export const when = (v: string | null | undefined) =>
  v
    ? new Date(v).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "never";
export const onDay = (v: string | null | undefined) =>
  v
    ? new Date(v).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
export const money = (n: number, cur: string) =>
  `${cur === "KES" ? "KSh" : cur} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** A list as a file for Excel. A cell that starts like a formula stays text. */
export function saveCsv(name: string, rows: Array<Array<unknown>>) {
  const cell = (v: unknown) => {
    const t = String(v ?? "");
    return `"${(/^[=+\-@\t]/.test(t) && !/^-?\d/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
  };
  const url = URL.createObjectURL(
    new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], {
      type: "text/csv",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

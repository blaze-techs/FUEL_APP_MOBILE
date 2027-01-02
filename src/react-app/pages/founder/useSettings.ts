import { useEffect, useState } from "react";
import type { PayWay, PlatformSettings } from "@/react-app/lib/plans";
import type { KeyInfo, Provider, ProviderInfo } from "./Connect";
import { founder, useDo, useFounder } from "./api";

interface Answer {
  settings: PlatformSettings;
  open: Record<PayWay, boolean>;
  keys?: Record<Provider, KeyInfo>;
  providers?: Record<Provider, ProviderInfo>;
}

/** One part of what you set for the whole app, edited and then saved. */
export function useSettings<K extends keyof PlatformSettings>(part: K) {
  const from = useFounder<Answer>("settings");
  const { doing, run } = useDo(from.load);
  const [draft, setDraft] = useState<PlatformSettings[K] | null>(null);
  useEffect(() => {
    if (from.data) setDraft(structuredClone(from.data.settings[part]));
  }, [from.data, part]);
  const saved = from.data?.settings[part];
  const changed =
    draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);
  const save = (what = "", value: PlatformSettings[K] | null = draft) =>
    run(
      "save",
      () => founder("settings-save", { part, value, what }),
      "Saved. Every device has it within a few minutes.",
    );
  return { from, draft, setDraft, changed, save, saving: !!doing };
}

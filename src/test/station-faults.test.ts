import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const inserts: string[] = [];
vi.mock("@/react-app/lib/cloud-storage-service", () => {
  const cloudStorageService = {
    get: vi.fn(async () => null),
    getCached: vi.fn(() => null),
    set: vi.fn(async () => {}),
    subscribe: vi.fn(() => () => {}),
  };
  return { cloudStorageService, default: cloudStorageService };
});
vi.mock("@/supabase/client", () => {
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    from: (table: string) => ({
      insert: async () => {
        inserts.push(table);
        return { error: null };
      },
    }),
  };
  return { supabase, getSupabaseClient: () => supabase, default: supabase };
});

import { emit, initAutomationEngine } from "@/react-app/lib/automation-engine";
import {
  agreementEmailLink,
  useAgreements,
} from "@/react-app/lib/agreements-service";
import { isDeliverySale } from "@/react-app/lib/delivery-ledger";

describe("automation engine", () => {
  it("records opening stock once however often the session refreshes", async () => {
    await initAutomationEngine(null);
    await initAutomationEngine(null);
    await initAutomationEngine(null);
    emit({
      type: "product:created",
      stationId: "s",
      productId: "p",
      data: { stock_quantity: 20 },
    } as never);
    await new Promise((r) => setTimeout(r, 50));
    expect(inserts.filter((t) => t === "inventory_transactions")).toHaveLength(
      1,
    );
  });
});

describe("agreements", () => {
  it("finishes loading when there are none", async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const seen: boolean[] = [];
    const Probe = () => {
      seen.push(useAgreements("s", "u").loading);
      return null;
    };
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    expect(seen[0]).toBe(true);
    expect(seen.at(-1)).toBe(false);
    act(() => root.unmount());
  });

  it("writes the agreement into the email", () => {
    const link = agreementEmailLink(
      {
        title: "Supply & delivery",
        clientName: "Amina",
        clientEmail: "a@b.co",
        terms: "30 days",
        startDate: "2026-01-01",
        endDate: null,
      },
      "QA Station",
    );
    expect(link).toContain("subject=Supply%20%26%20delivery");
    expect(decodeURIComponent(link)).toContain("30 days");
    expect(decodeURIComponent(link)).not.toContain("End date");
  });
});

describe("delivery revenue", () => {
  it("counts supplies only", () => {
    const rows = [
      { reg: "KAA 001A", amount: 17000 },
      { reg: "PAYMENT", amount: -5000 },
      { reg: "Carried Over Debt", amount: 9000 },
      { reg: "POS", amount: 500 },
      { reg: "POS (paid)", amount: 0 },
    ];
    expect(rows.filter(isDeliverySale).reduce((s, r) => s + r.amount, 0)).toBe(
      17000,
    );
  });
});

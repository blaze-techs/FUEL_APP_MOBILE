import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tx: {} as Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  anomalies: [] as Record<string, unknown>[],
}));

vi.mock("../server/vercel-api/_lib/mpesa.js", () => ({
  auditServer: vi.fn(async () => {}),
  callbackMetadata: (items: { Name: string; Value: unknown }[]) =>
    Object.fromEntries(items.map((i) => [i.Name, i.Value])),
}));
vi.mock("../server/vercel-api/_lib/supabase-admin.js", () => ({
  supabaseAdmin: {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.tx, error: null }),
          neq: () => ({ maybeSingle: async () => ({ data: null }) }),
        }),
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table === "anomaly_events") state.anomalies.push(row);
        return { error: null };
      },
      update: (row: Record<string, unknown>) => {
        state.updates.push(row);
        return { eq: async () => ({ error: null }) };
      },
    }),
  },
}));

import { POST } from "../server/vercel-api/mpesa/callback";

const callback = (code: number, amount?: number) =>
  POST(
    new Request("https://x.test/api/mpesa/callback", {
      method: "POST",
      body: JSON.stringify({
        Body: {
          stkCallback: {
            CheckoutRequestID: "c1",
            ResultCode: code,
            CallbackMetadata: {
              Item:
                amount === undefined
                  ? []
                  : [
                      { Name: "Amount", Value: amount },
                      { Name: "MpesaReceiptNumber", Value: "TST123" },
                    ],
            },
          },
        },
      }),
    }),
  );

describe("M-Pesa callback", () => {
  beforeEach(() => {
    state.tx = { id: "t", station_id: "s", amount: 1000, status: "pending" };
    state.updates = [];
    state.anomalies = [];
  });

  it("confirms a payment of the right amount", async () => {
    await callback(0, 1000);
    expect(state.updates[0]).toMatchObject({ status: "confirmed" });
  });

  it("holds a wrong amount for review instead of confirming it", async () => {
    await callback(0, 1);
    expect(state.updates[0]).toMatchObject({
      status: "pending",
      confirmed_at: null,
    });
    expect(state.anomalies[0]).toMatchObject({
      anomaly_type: "payment_mismatch",
    });
  });

  it("does not let a later callback rewrite a settled payment", async () => {
    state.tx.status = "confirmed";
    await callback(1032);
    expect(state.updates).toEqual([]);
  });

  it("records a cancelled payment as failed", async () => {
    await callback(1032);
    expect(state.updates[0]).toMatchObject({ status: "failed" });
  });
});

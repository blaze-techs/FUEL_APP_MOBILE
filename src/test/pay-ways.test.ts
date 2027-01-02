import { afterEach, describe, expect, it, vi } from "vitest";
import {
  askCompany,
  cleanKeys,
  isProvider,
  openCheckout,
} from "@/server/vercel-api/_lib/pay-ways";
import { ending } from "@/server/vercel-api/_lib/vault";
import { cleanPlatform, moneyOf } from "@/react-app/lib/plans";

const answer = (body: unknown, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
afterEach(() => vi.unstubAllGlobals());

describe("payment companies", () => {
  it("takes live keys only", () => {
    expect(() => cleanKeys("card", { secretKey: "sk_test_1" })).toThrow(/live/);
    expect(() => cleanKeys("stripe", { secretKey: "pk_live_1" })).toThrow();
    expect(() => cleanKeys("paypal", { clientId: "a" })).toThrow(/Fill in/);
    expect(cleanKeys("card", { secretKey: " sk_live_1 ", other: "x" })).toEqual(
      { secretKey: "sk_live_1" },
    );
    expect(isProvider("constructor")).toBe(false);
    expect(isProvider("manual")).toBe(false);
  });
  it("shows only the end of a long key", () => {
    expect(ending("sk_live_1234567890")).toBe("…7890");
    expect(ending("123456")).toBe("set");
  });
  const row = {
    reference: "R1",
    checkout: "cs_1",
    stationId: "S1",
    old: false,
  };
  it("believes the company, and only for this station", async () => {
    const paid = {
      id: "cs_1",
      livemode: true,
      payment_status: "paid",
      amount_total: 1900,
      currency: "usd",
      client_reference_id: "R1",
      metadata: { product: "FuelPro", stationId: "S1" },
    };
    answer(paid);
    expect(await askCompany("stripe", { secretKey: "k" }, row)).toMatchObject({
      is: "paid",
      amount: 19,
      currency: "USD",
    });
    answer({ ...paid, metadata: { product: "FuelPro", stationId: "S2" } });
    expect((await askCompany("stripe", { secretKey: "k" }, row)).is).toBe(
      "failed",
    );
    answer({ ...paid, livemode: false });
    expect((await askCompany("stripe", { secretKey: "k" }, row)).is).toBe(
      "failed",
    );
    answer({ ...paid, payment_status: "unpaid", status: "open" });
    expect((await askCompany("stripe", { secretKey: "k" }, row)).is).toBe(
      "open",
    );
  });
  it("gives no page when the company refuses", async () => {
    answer({ status: false, message: "Currency not supported" }, 400);
    await expect(
      openCheckout(
        "card",
        { secretKey: "k" },
        {
          reference: "R1",
          amount: 10,
          currency: "USD",
          email: "a@example.test",
          back: "https://fuel-app-mobile.pages.dev/",
          stationId: "S1",
          meta: {},
        },
      ),
    ).rejects.toThrow("Currency not supported");
  });
  it("starts closed, and each has its money", () => {
    const s = cleanPlatform({
      ways: { stripe: { on: "yes", currency: "EUR" } },
    });
    expect(s.ways.stripe).toEqual({ on: false, currency: "USD" });
    expect(s.ways.paypal.on).toBe(false);
    expect(moneyOf("paypal", s)).toBe("USD");
    expect(moneyOf("flutterwave", s)).toBe("KES");
    expect(moneyOf("mpesa", s)).toBe("KES");
  });
});

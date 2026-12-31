import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/supabase/client", () => ({ getSupabaseClient: vi.fn() }));

import { onRequestGet } from "../../functions/api/payslip-link";
import {
  mpesaStkPush,
  payheroOutcome,
  payheroStatus,
  stkOutcome,
} from "../server/vercel-api/_lib/integrations-core";
import {
  mpesaTimestamp,
  normalizeKenyanPhone,
} from "../server/vercel-api/_lib/mpesa";
import { paymentOutcome } from "@/react-app/lib/integrations-client";
import { privateFilePath } from "@/react-app/lib/private-files";

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe("payment results", () => {
  it("reads only a definite M-PESA answer as a result", () => {
    const answer = (ResultCode?: string, ResponseCode = "0") =>
      stkOutcome({ ResponseCode, ResultCode });
    expect(answer("0")).toBe("paid");
    expect(answer("1032")).toBe("failed");
    expect(answer("4999")).toBe("pending");
    expect(answer()).toBe("pending");
    expect(stkOutcome({ errorCode: "500.001.1001" })).toBe("pending");
  });

  it("never reads a queued PayHero request as paid", async () => {
    expect(payheroOutcome("QUEUED")).toBe("pending");
    vi.stubGlobal("fetch", async () =>
      reply({ success: true, status: "QUEUED" }),
    );
    const r = await payheroStatus({
      creds: { apiUsername: "u", apiPassword: "p", channelId: "1" } as never,
      reference: "E8",
    });
    expect([r.success, r.outcome]).toEqual([false, "pending"]);
  });

  it("treats anything unknown as pending in the app", () => {
    expect(paymentOutcome({ success: true })).toBe("pending");
    expect(paymentOutcome({ success: true, outcome: "paid" })).toBe("paid");
  });
});

describe("M-PESA requests", () => {
  it("uses Kenyan time and accepts numbers as people type them", () => {
    expect(mpesaTimestamp(new Date("2026-12-31T22:30:05Z"))).toBe(
      "20270101013005",
    );
    for (const n of ["0712345678", "712345678", "+254 712 345 678"])
      expect(normalizeKenyanPhone(n)).toBe("254712345678");
  });

  it.each([
    ["buy_goods", "CustomerBuyGoodsOnline", "999"],
    ["paybill", "CustomerPayBillOnline", "555"],
  ] as const)("sends a %s request", async (type, expected, signer) => {
    let sent: any;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.includes("oauth")) return reply({ access_token: "t" });
      sent = JSON.parse(String(init.body));
      return reply({ ResponseCode: "0", CheckoutRequestID: "c" });
    });
    await mpesaStkPush({
      creds: {
        consumerKey: "k",
        consumerSecret: "s",
        passkey: "p",
        shortcode: "555",
        storeNumber: "999",
        type,
        environment: "production",
      },
      phoneNumber: "0712345678",
      amount: 10,
    });
    expect(sent).toMatchObject({
      TransactionType: expected,
      BusinessShortCode: signer,
      PartyB: "555",
    });
  });
});

describe("private files", () => {
  const base = "https://x.supabase.co/storage/v1/object";
  it("finds the path in old addresses and leaves other links alone", () => {
    expect(
      privateFilePath(`${base}/public/fuelpro-files/documents/u/a%20b.pdf`),
    ).toBe("documents/u/a b.pdf");
    expect(privateFilePath("documents/u/a.pdf")).toBe("documents/u/a.pdf");
    expect(privateFilePath("https://example.com/a.pdf")).toBeNull();
    expect(privateFilePath("data:text/plain,hi")).toBeNull();
  });

  it("signs a payslip when its short link is opened", async () => {
    const S = "https://x.supabase.co";
    vi.stubGlobal("fetch", async (url: string | URL) =>
      String(url).includes("/rest/v1/")
        ? reply([
            {
              id: "1",
              data: { url: `${base}/public/fuelpro-files/payslips/u/p.pdf` },
            },
          ])
        : String(url) === `${base}/sign/fuelpro-files/payslips/u/p.pdf`
          ? reply({ signedURL: "/object/sign/fuelpro-files/p?token=t" })
          : reply({}, 400),
    );
    const res = await (onRequestGet as any)({
      request: new Request("https://app/api/payslip-link?code=abcdefghijkl"),
      env: { SUPABASE_URL: S, SUPABASE_SERVICE_ROLE_KEY: "k" },
    });
    expect(res.headers.get("Location")).toBe(
      `${S}/storage/v1/object/sign/fuelpro-files/p?token=t`,
    );
  });
});

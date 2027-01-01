import { afterEach, describe, expect, it, vi } from "vitest";
import { extractSalesSheetFromText } from "@/react-app/lib/sales-scan-parser";
import {
  geminiExtractFuelSales,
  forgetReadings,
  readAnyDocument,
} from "@/react-app/lib/gemini-vision-ocr";
import handler from "../../api/gemini-ocr";

// Handwritten sheet the operator photographed (closing line written FIRST).
const SHEET = `Pump C Petrol
78,501,375.14 - 513,236.27
78,452,040.14 - 513,025.67
=> 49,335 ksh

Pump A Diesel
233,331,059.16 - 1650,964.48
233,316,718.16 - 1650,903.23
=> 14,341 ksh

Pump A Petrol
174,781,841.44 - 1213,846.53
174,756,373.44 - 1213,738.41
=> 25,468 ksh

Total sales - 89,144 ksh
Expense
Supper - 100 ksh
Saloon - 1,120 ksh
Till - 50,123 ksh

Cash => 37,801 ksh

Deepstick petrol - 5,800
Diesel - 3,250`;

describe("handwritten pump sheet (closing line first)", () => {
  const f = extractSalesSheetFromText(SHEET);
  it("reads all three nozzles with labels, fuel and positive sales", () => {
    expect(f.pumps).toHaveLength(3);
    expect(f.pumps.map((p) => [p.name, p.fuelType, p.salesAmount])).toEqual([
      ["Pump C", "petrol", 49335],
      ["Pump A", "diesel", 14341],
      ["Pump A", "petrol", 25468],
    ]);
    for (const p of f.pumps) {
      expect(p.closingReading).toBeGreaterThan(p.openingReading);
      expect(p.closingLitres).toBeGreaterThan(p.openingLitres);
    }
  });
  it("reads totals, till, cash, expenses and deepsticks", () => {
    expect(f.totalSales).toBe(89144);
    expect(f.tillAmount).toBe(50123);
    expect(f.cashAmount).toBe(37801);
    expect(f.expenses).toEqual([
      { name: "Supper", amount: 100 },
      { name: "Saloon", amount: 1120 },
    ]);
    expect(f.tanks).toEqual([
      { fuelType: "petrol", closing: 5800 },
      { fuelType: "diesel", closing: 3250 },
    ]);
  });
  it("reconciles: pumps = total, till + cash = total - expenses", () => {
    expect(f.pumps.reduce((s, p) => s + p.salesAmount, 0)).toBe(f.totalSales);
    expect(f.tillAmount! + f.cashAmount!).toBe(f.totalSales! - 1220);
  });
});

const jpeg = () =>
  new File([new Uint8Array(2000)], "sheet.jpg", { type: "image/jpeg" });
const ok = (extracted: unknown) =>
  new Response(JSON.stringify({ success: true, extracted }), { status: 200 });

describe("client AI relay", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetReadings();
  });
  it("falls back to the direct endpoint when the host serves HTML for /api", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(String(url));
      if (String(url) === "/api/gemini-ocr")
        return new Response("<!doctype html><html></html>", { status: 200 });
      return ok({ pumps: [{ visiblePumpId: "Pump C" }] });
    });
    const r = await geminiExtractFuelSales(jpeg(), {}, "tok");
    expect(calls).toEqual([
      "/api/gemini-ocr",
      "https://fuel-app-mobile.vercel.app/api/gemini-ocr",
    ]);
    expect(r.pumps).toHaveLength(1);
    expect(r.expenses).toEqual([]); // missing arrays are normalised, not thrown on
  });
  it("does not retry elsewhere on auth errors and reports the reason", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: "Authenticated FuelPro session required",
          }),
          { status: 401 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(geminiExtractFuelSales(jpeg(), {}, "tok")).rejects.toThrow(
      /session required/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  const down = (status: number) =>
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: `Gemini upstream ${status}`,
          }),
          { status },
        ),
    );
  it("reports both attempts when this host cannot serve it", async () => {
    vi.stubGlobal("fetch", down(503));
    await expect(geminiExtractFuelSales(jpeg(), {}, "tok")).rejects.toThrow(
      /503.*direct retry/,
    );
  });
  it("does not wait twice for a reader that failed, nor with the next file", async () => {
    const fetchMock = down(502);
    vi.stubGlobal("fetch", fetchMock);
    await expect(geminiExtractFuelSales(jpeg(), {}, "tok")).rejects.toThrow();
    await expect(geminiExtractFuelSales(jpeg(), {}, "tok")).rejects.toThrow(
      /a moment ago/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("reads the same document once", async () => {
    const fetchMock = vi.fn(async () => ok({ document_type: "invoice" }));
    vi.stubGlobal("fetch", fetchMock);
    await readAnyDocument(jpeg());
    await readAnyDocument(jpeg());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("server model fallback", () => {
  afterEach(() => vi.unstubAllGlobals());
  const run = async (geminiStatuses: number[]) => {
    process.env.GEMINI_API_KEY = "k";
    process.env.SUPABASE_URL = "https://s.example";
    process.env.SUPABASE_ANON_KEY = "a";
    const models: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).includes("/auth/v1/user"))
        return new Response("{}", { status: 200 });
      models.push(
        decodeURIComponent(String(url).split("/models/")[1].split(":")[0]),
      );
      const status = geminiStatuses[models.length - 1] ?? 200;
      if (status !== 200) return new Response("{}", { status });
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: JSON.stringify({ pumps: [] }) }] } },
          ],
        }),
        { status: 200 },
      );
    });
    const out: { status?: number; body?: any } = {};
    const req: any = {
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: {
        mimeType: "image/jpeg",
        data: "AAAA",
        task: "fuel_sales",
        context: {},
      },
    };
    const res: any = {
      setHeader() {},
      end(b: string) {
        out.body = b ? JSON.parse(b) : null;
      },
      set statusCode(v: number) {
        out.status = v;
      },
      get statusCode() {
        return out.status ?? 200;
      },
    };
    await handler(req, res);
    return { out, models };
  };
  it("moves past rejected models/configs until one answers", async () => {
    const { out, models } = await run([400, 404, 429]);
    expect(out.status).toBe(200);
    expect(out.body.success).toBe(true);
    expect(models.length).toBe(4);
  });
  it("returns a clear error only when every candidate fails", async () => {
    const { out } = await run(Array(20).fill(503));
    expect(out.status).toBe(502);
    expect(out.body.error).toMatch(/Gemini upstream 503/);
  });
});

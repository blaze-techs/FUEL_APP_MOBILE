import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  files: new Map<string, { size: number; mimetype: string }>(),
}));
vi.mock("../server/vercel-api/_lib/supabase-admin", () => {
  const from = () => {
    const q: any = { _f: [] as Array<(r: any) => boolean> };
    q.select = () => q;
    q.eq = (k: string, v: string) => (q._f.push((r: any) => r[k] === v), q);
    q.like = (k: string, v: string) => (
      q._f.push((r: any) => String(r[k]).startsWith(v.replace(/%$/, ""))),
      q
    );
    q.limit = async () => ({
      data: [...db.rows.values()].filter((r) => q._f.every((f: any) => f(r))),
      error: null,
    });
    q.insert = async (r: any) => {
      if (db.rows.has(r.id)) return { error: { code: "23505", message: "" } };
      db.rows.set(r.id, r);
      return { error: null };
    };
    return q;
  };
  return {
    supabaseAdmin: {
      from,
      storage: {
        from: () => ({
          createSignedUploadUrl: async () => ({ data: { token: "up" } }),
          list: async (folder: string, { search }: { search: string }) => ({
            data: [...db.files]
              .filter(([p]) => p.startsWith(`${folder}/${search}`))
              .map(([p, metadata]) => ({ name: p.split("/").pop(), metadata })),
          }),
          remove: async (l: string[]) => l.forEach((p) => db.files.delete(p)),
        }),
      },
    },
  };
});
vi.mock("../server/vercel-api/_lib/mpesa", () => ({}));
vi.mock("../server/vercel-api/customer-mini-site", async () => ({
  decode: (x: unknown) => x,
  safeName: (n: string) => n.replace(/[^a-zA-Z0-9._ -]/g, "_") || "document",
  bodyJson: async (r: any) => r.body,
  json: (res: any, code: number, body: unknown) => {
    res.code = code;
    res.body = body;
  },
}));
import handler, { detailsOf } from "../server/vercel-api/customer-upload";
import { paymentIn } from "@/react-app/lib/customer-uploads";

const TOKEN = "AbCdEf123456";
let ip = 0;
const call = async (body: Record<string, unknown>) => {
  const res: any = { setHeader() {}, end() {} };
  await handler(
    {
      method: "POST",
      headers: { "x-forwarded-for": `10.0.0.${++ip}` },
      body: { token: TOKEN, ...body },
    } as any,
    res,
  );
  return { code: res.code, ...res.body };
};
const page = (over = {}) => ({
  id: `customer_portal_${TOKEN}__own1__st1`,
  owner_id: "own1",
  station_id: "st1",
  data: {
    token: TOKEN,
    accountId: "c1",
    customerName: "Acme",
    expiresAt: "2099-01-01",
    ...over,
  },
});
const file = { name: "proof.jpg", type: "image/jpeg", size: 1000 };
const papers = () =>
  [...db.rows.values()].filter((r) => r.id.startsWith("customer_upload_"));

describe("papers from a customer's page", () => {
  beforeEach(() => {
    db.rows.clear();
    db.files.clear();
    db.rows.set("p", page());
  });

  it("keeps a paper for the owner of the page, after the file is there", async () => {
    const s = await call({ action: "start", ...file });
    expect(s.path).toBe(`customer-uploads/own1/${s.id}-proof.jpg`);
    expect((await call({ action: "finish", ...file, id: s.id })).code).toBe(
      422,
    );
    db.files.set(s.path, { size: 900, mimetype: "image/jpeg" });
    const more = { ...file, id: s.id, kind: "payment", amount: "1500" };
    expect((await call({ action: "finish", ...more })).code).toBe(200);
    // A lost answer makes the phone send it twice. It stays one.
    await call({ action: "finish", ...more });
    expect(papers()).toHaveLength(1);
    expect(papers()[0]).toMatchObject({
      id: `customer_upload_${TOKEN}-${s.id}__own1__st1`,
      owner_id: "own1",
      data: { accountId: "c1", amount: 1500, size: 900, status: "new" },
    });
    const { sent } = await call({ action: "list" });
    expect(sent[0]).toMatchObject({ name: "proof.jpg", status: "new" });
    expect(JSON.stringify(sent)).not.toContain("customer-uploads");
  });

  it("refuses ended pages, other kinds of files and big ones", async () => {
    expect((await call({ action: "list", token: "nope" })).code).toBe(404);
    expect(
      (await call({ action: "start", ...file, type: "text/html" })).reason,
    ).toBe("wrong_type");
    expect((await call({ action: "start", ...file, size: 2e8 })).code).toBe(
      413,
    );
    db.rows.set("p", page({ expiresAt: "2020-01-01" }));
    expect((await call({ action: "start", ...file })).code).toBe(404);
  });

  it("goes by what was stored, not by what the page says", async () => {
    const s = await call({ action: "start", ...file });
    db.files.set(s.path, { size: 10, mimetype: "text/html" });
    expect((await call({ action: "finish", ...file, id: s.id })).code).toBe(
      400,
    );
    expect(db.files.size).toBe(0);
    expect(papers()).toHaveLength(0);
  });

  it("stops after twenty in a day", async () => {
    for (let i = 0; i < 20; i++)
      expect((await call({ action: "tell", amount: 5 })).code).toBe(200);
    expect((await call({ action: "tell", amount: 5 })).reason).toBe(
      "too_many_files",
    );
  });

  it("keeps what the customer writes short and plain", () => {
    expect(
      detailsOf({ kind: "x", amount: "-4", code: "ab<c1", note: "a\u0000b" }),
    ).toEqual({ kind: "other", amount: 0, code: "ABC1", note: "a b" });
  });
});

describe("the payment on a paper", () => {
  const pay = (fields: Record<string, string>) => ({
    id: "1",
    kind: "payment" as const,
    fields,
    check: [],
  });
  it("takes it from one payment, or from the words", () => {
    expect(
      paymentIn({
        items: [
          pay({ amount: "1500", receipt: "tk1abc2def", date: "2027-01-01" }),
        ],
        text: "",
      }),
    ).toMatchObject({ amount: 1500, code: "TK1ABC2DEF", day: "2027-01-01" });
    expect(
      paymentIn({
        items: [],
        text: "TK1ABC2DEF Confirmed. Ksh2,300.00 sent to A STATION",
      }),
    ).toMatchObject({ amount: 2300, code: "TK1ABC2DEF" });
  });
  it("does not guess between several payments", () => {
    const f = paymentIn({
      items: [pay({ amount: "1" }), pay({ amount: "2" })],
      text: "Ksh 50 paid",
    });
    expect(f.amount).toBeUndefined();
    expect(f.kinds).toEqual({ payment: 2 });
  });
});

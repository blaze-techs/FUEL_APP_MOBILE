// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { printElement, printHtml } from "@/react-app/lib/unified-print";

const QUEUE = "fuelpro_print_queue";
const HISTORY = "fuelpro_print_history_default";
const job = (id: string, status: string) => ({
  id,
  type: "report",
  content: { html: `<h1>${id}</h1>`, name: "x" },
  status,
  retries: 0,
  maxRetries: 3,
  createdAt: "2027-01-01T08:00:00Z",
});
const stored = (key: string) => JSON.parse(localStorage.getItem(key) || "[]");
const settle = () => new Promise((r) => setTimeout(r, 100));

async function openApp() {
  vi.resetModules();
  const { silentPrintService } =
    await import("@/react-app/lib/silent-print-service");
  await settle();
  return silentPrintService;
}

/** Pages printed, as text. */
let printed: string[] = [];
beforeEach(() => {
  localStorage.clear();
  printed = [];
  window.print = () => {
    printed.push(
      document.getElementById("fuelpro-print-root")?.shadowRoot?.innerHTML ||
        "",
    );
    window.dispatchEvent(new Event("afterprint"));
  };
});

describe("the print window only opens when someone prints", () => {
  it("does not print jobs left from an earlier visit", async () => {
    localStorage.setItem(
      QUEUE,
      JSON.stringify([job("a", "processing"), job("b", "pending")]),
    );
    const service = await openApp();
    expect(printed).toEqual([]);
    expect(stored(QUEUE)).toEqual([]);
    expect(stored(HISTORY).map((j: any) => j.status)).toEqual([
      "failed",
      "failed",
    ]);
    service.destroy();
  });

  it("forgets a document once it was printed", async () => {
    const service = await openApp();
    await service.queueReport("<h1>Today</h1>", "Today");
    await settle();
    expect(printed).toHaveLength(1);
    expect(stored(QUEUE)).toEqual([]);
    service.destroy();
    (await openApp()).destroy();
    expect(printed).toHaveLength(1);
  });

  it("does not put a printed document back as failed", async () => {
    localStorage.setItem(QUEUE, JSON.stringify([job("a", "processing")]));
    localStorage.setItem(HISTORY, JSON.stringify([job("a", "completed")]));
    (await openApp()).destroy();
    expect(stored(HISTORY)).toHaveLength(1);
  });

  it("prints the amounts of a sales report", async () => {
    const service = await openApp();
    await service.queueSalesReport({
      currency: "KSh",
      fuelTypes: ["petrol"],
      entries: [
        {
          date: "1",
          fuelSales: { petrol: { sales: 1500, litres: 6 } },
          totalSales: 1500,
        },
      ],
      totals: { petrol: 1500 },
    });
    await settle();
    expect(printed[0]).not.toContain("[object Object]");
    expect(printed[0].match(/KSh 1,500/g)).toHaveLength(4);
    service.destroy();
  });
});

describe("the paper", () => {
  it("is visible although the app hides everything when printing", async () => {
    let css = "";
    const print = window.print;
    window.print = () => {
      css = document.getElementById("fuelpro-print-style")?.textContent || "";
      print();
    };
    await printHtml("<p>Hello</p>");
    expect(css).toMatch(
      /#fuelpro-print-root \{ visibility: visible !important; \}/,
    );
    expect(css).toMatch(/overflow: visible !important/);
    expect(printed[0]).toContain("<p>Hello</p>");
  });

  it("keeps rows as rows and leaves hidden parts and buttons out", async () => {
    const el = document.createElement("div");
    el.innerHTML =
      '<div id="r" style="display:flex;justify-content:space-between"><span>Cash</span><b>5</b></div><p id="h" style="display:none">secret</p><button>Edit</button>';
    document.body.append(el);
    await printElement(el);
    const out = document.createElement("div");
    out.innerHTML = printed[0];
    expect(out.querySelector<HTMLElement>("#r")!.style.display).toBe("flex");
    expect(out.querySelector<HTMLElement>("#h")!.style.display).toBe("none");
    expect(out.querySelector("button")).toBeNull();
  });
});

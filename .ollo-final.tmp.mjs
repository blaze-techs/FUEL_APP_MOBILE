import { chromium } from "@playwright/test";
const HOST = process.argv[2];
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const adReqs = [];
page.on("request", (r) => {
  const u = r.url();
  if (/doubleclick|googlesyndication|adsterra|highperformanceformat|popads|propeller|onclickads|adnxs/i.test(u)) adReqs.push(u.slice(0, 80));
});
const out = { host: HOST };
await page.goto(HOST + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(4000);
if (await page.locator('input[type="email"]').first().count()) {
  await page.locator('input[type="email"]').first().fill("founder.qa.fuelpro@gmail.com");
  await page.locator('input[type="password"]').first().fill("FuelPro@2026!");
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(9000);
}
for (const l of ["Skip tour", "Skip"]) {
  const b = page.getByRole("button", { name: l }).first();
  if (await b.count()) { await b.click().catch(() => {}); break; }
}
await page.evaluate(() => window.dispatchEvent(new CustomEvent("changeTab", { detail: "news" })));
await page.waitForTimeout(2500);
const mt = page.getByRole("button", { name: /^Movies/i }).first();
if (await mt.count()) await mt.click();
await page.waitForTimeout(2000);

const t0 = Date.now();
await page.getByRole("button", { name: "OlloFlix", exact: true }).first().click();
let loadMs = null;
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(500);
  if (!(await page.evaluate(() => document.body.innerText.includes("Loading movies")))) { loadMs = Date.now() - t0; break; }
}
out.catalogLoadMs = loadMs;

// Search a series and open its detail modal by clicking its poster.
await page.getByPlaceholder(/Search/i).first().fill("game of thrones").catch(() => {});
await page.waitForTimeout(4500);
const poster = page.locator('img[alt="Game of Thrones"]').first();
out.posterFound = await poster.count();
if (out.posterFound) {
  await poster.click({ force: true });
  await page.waitForTimeout(7000);
  out.modal = await page.evaluate(() => {
    const overlay = [...document.querySelectorAll("div")].find((d) => d.className.includes("fixed inset-0") && d.className.includes("z-50"));
    if (!overlay) return { open: false };
    const t = overlay.innerText;
    return {
      open: true,
      watchNow: /Watch Now/i.test(t),
      seasons: [...overlay.querySelectorAll("select option")].map((o) => o.textContent.trim()),
      episodes: (t.match(/S\d+\s*E\d+/g) || []).slice(0, 5),
      imdb: /tt\d{5,}/.test(t),
      sample: t.slice(0, 220).replace(/\n+/g, " | "),
    };
  });
  if (out.modal?.open) {
    const watch = page.getByRole("button", { name: /Watch Now/i }).first();
    if (await watch.count()) {
      await watch.click();
      await page.waitForTimeout(9000);
      out.player = await page.evaluate(() => ({
        iframes: [...document.querySelectorAll("iframe")].map((f) => (f.src || "").slice(0, 70)),
        videos: document.querySelectorAll("video").length,
        text: /Click to play|Reconnecting|Trying next|Switch|Keep waiting/i.test(document.body.innerText),
      }));
    }
  }
}
out.adReqs = [...new Set(adReqs)];
console.log(JSON.stringify(out, null, 2));
await browser.close();

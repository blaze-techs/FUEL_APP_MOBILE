import { chromium } from "@playwright/test";
const HOST = process.argv[2];
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const api = [];
page.on("response", async (r) => {
  const u = r.url();
  if (u.includes("/api/movies") && u.includes("olloflix")) {
    let body = "";
    try { body = (await r.text()).slice(0, 160); } catch {}
    api.push(`${r.status()} ${u.replace(HOST, "")} :: ${body}`);
  }
});
await page.goto(HOST + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(4000);
if (await page.locator('input[type="email"]').first().count()) {
  await page.locator('input[type="email"]').first().fill("founder.qa.fuelpro@gmail.com");
  await page.locator('input[type="password"]').first().fill("FuelPro@2026!");
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(9000);
}
for (const l of ["Skip tour", "Skip"]) { const b = page.getByRole("button", { name: l }).first(); if (await b.count()) { await b.click().catch(()=>{}); break; } }
await page.evaluate(() => window.dispatchEvent(new CustomEvent("changeTab", { detail: "news" })));
await page.waitForTimeout(2500);
const mt = page.getByRole("button", { name: /^Movies/i }).first(); if (await mt.count()) await mt.click();
await page.waitForTimeout(2000);
await page.getByRole("button", { name: "OlloFlix", exact: true }).first().click();
await page.waitForTimeout(5000);
await page.getByPlaceholder(/Search/i).first().fill("game of thrones").catch(()=>{});
await page.waitForTimeout(4500);
await page.locator('img[alt="Game of Thrones"]').first().click({ force: true });
await page.waitForTimeout(12000);
const dump = await page.evaluate(() => {
  const overlay = [...document.querySelectorAll("div")].find((d) => d.className.includes("fixed inset-0") && d.className.includes("z-50"));
  return overlay ? overlay.innerText.replace(/\n+/g, " | ").slice(0, 1400) : "NO MODAL";
});
console.log("API:", api.filter(a=>a.includes("mode=title")).slice(0,3));
console.log("MODAL:", dump);
await browser.close();

import { chromium } from "@playwright/test";
const HOST = process.argv[2] || "https://fuel-app-mobile.pages.dev";
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const responses = [];
page.on("response", async (r) => {
  const u = r.url();
  if (u.includes("/api/movies") && u.includes("olloflix")) {
    responses.push(`${r.status()} ${u.replace(HOST, "")}`);
  }
});
await page.goto(HOST + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(4000);
const emailInput = page.locator('input[type="email"]').first();
if (await emailInput.count()) {
  await emailInput.fill("founder.qa.fuelpro@gmail.com");
  await page.locator('input[type="password"]').first().fill("FuelPro@2026!");
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(9000);
}
for (const label of ["Skip tour", "Skip"]) {
  const b = page.getByRole("button", { name: label }).first();
  if (await b.count()) { await b.click().catch(() => {}); break; }
}
await page.evaluate(() => window.dispatchEvent(new CustomEvent("changeTab", { detail: "news" })));
await page.waitForTimeout(2500);
const moviesTab = page.getByRole("button", { name: /^Movies/i }).first();
if (await moviesTab.count()) await moviesTab.click();
await page.waitForTimeout(3000);
await page.getByRole("button", { name: "OlloFlix", exact: true }).first().click();

let loadedAt = null;
const t0 = Date.now();
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(1000);
  const txt = await page.evaluate(() => document.body.innerText);
  if (!txt.includes("Loading movies")) { loadedAt = Date.now() - t0; break; }
}
const info = await page.evaluate(() => {
  const text = document.body.innerText;
  const start = text.indexOf("SOURCE");
  return {
    imgs: document.querySelectorAll("img").length,
    cardButtons: document.querySelectorAll("button > div > img, button img").length,
    slice: text.slice(Math.max(0, start), start + 1200),
  };
});
console.log("responses:", responses);
console.log("loadedAfterMs:", loadedAt);
console.log("imgs:", info.imgs, "cardImgs:", info.cardButtons);
console.log(info.slice);
await page.screenshot({ path: "/tmp/ollo-movies.png" });
await browser.close();

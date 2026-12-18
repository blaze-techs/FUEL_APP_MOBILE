import { chromium } from "@playwright/test";
const HOST = process.argv[2] || "https://fuel-app-mobile.pages.dev";
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const reqs = [];
page.on("request", (r) => {
  const u = r.url();
  if (u.includes("/api/movies")) reqs.push(u.replace(HOST, ""));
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
await page.waitForTimeout(7000);

const info = await page.evaluate(() => {
  const text = document.body.innerText;
  const start = text.indexOf("Source");
  return {
    imgs: document.querySelectorAll("img").length,
    slice: text.slice(Math.max(0, start - 200), start + 1400),
  };
});
console.log("=== api/movies requests:", reqs.filter((r) => r.includes("olloflix")).slice(0, 6));
console.log("=== imgs:", info.imgs);
console.log("=== visible text:\n" + info.slice);
await page.screenshot({ path: "/tmp/ollo-movies.png", fullPage: false });
await browser.close();

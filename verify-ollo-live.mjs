import { chromium } from "@playwright/test";

const HOST = process.argv[2] || "https://fuel-app-mobile.pages.dev";
const EMAIL = "founder.qa.fuelpro@gmail.com";
const PASS = "FuelPro@2026!";

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text().slice(0, 160));
});
page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e).slice(0, 160)));

await page.goto(HOST + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(4000);

// Sign in if the login form is showing.
const emailInput = page.locator('input[type="email"]').first();
if (await emailInput.count()) {
  await emailInput.fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASS);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(9000);
}
// Dismiss the onboarding tour if present.
for (const label of ["Skip tour", "Skip"]) {
  const btn = page.getByRole("button", { name: label }).first();
  if (await btn.count()) { await btn.click().catch(() => {}); break; }
}
await page.waitForTimeout(1500);

// News -> Movies
await page.evaluate(() =>
  window.dispatchEvent(new CustomEvent("changeTab", { detail: "news" })),
);
await page.waitForTimeout(2500);
const moviesTab = page.getByRole("button", { name: /^Movies/i }).first();
if (await moviesTab.count()) { await moviesTab.click(); }
await page.waitForTimeout(3500);

const hasSwitcher = await page.getByText("Source", { exact: true }).count();
const olloflixBtn = page.getByRole("button", { name: "OlloFlix", exact: true }).first();
const before = await page.getByText(/Avengers: Doomsday/).count();
await olloflixBtn.click();
await page.waitForTimeout(6000);
const after = await page.getByText(/Avengers: Doomsday|Dune: Part Three/).count();
const newMoviesPill = await page.getByRole("button", { name: "New movies", exact: true }).count();
const adFree = await page.getByText(/Ad-free/).count();
// Card count as a proxy for the rendered grid.
const cards = await page.locator("button:has(img)").count();

// Open a title, check detail renders seasons/episodes for a series.
await page.getByPlaceholder(/Search/i).first().fill("game of thrones").catch(() => {});
await page.waitForTimeout(4000);
const got = await page.getByText(/Game of Thrones/i).count();
let detailInfo = null;
if (got) {
  await page.getByText(/Game of Thrones/i).first().click();
  await page.waitForTimeout(5000);
  detailInfo = await page.evaluate(() => {
    const t = document.body.innerText;
    return {
      hasWatch: /Watch/i.test(t),
      hasSeasons: /Season/i.test(t),
      hasEpisode: /Episode|S1|E1/i.test(t),
      snippet: t.slice(0, 0),
    };
  });
}
console.log(JSON.stringify({
  host: HOST,
  hasSwitcher,
  before,
  after,
  newMoviesPill,
  adFree,
  cards,
  got,
  detailInfo,
  errors: [...new Set(errors)].slice(0, 8),
}, null, 2));
await browser.close();

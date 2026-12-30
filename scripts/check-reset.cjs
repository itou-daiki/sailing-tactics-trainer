// Run against npm run dev with Playwright available on NODE_PATH.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const test = require("node:test");

test("SHIFT LAB and RACE LAB restart without carrying over live actions", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const click = (name) => page.getByRole("button", { name }).click();
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
    const port = Number(process.env.PORT || 5173);
    await page.goto(`http://127.0.0.1:${port}/sailing-tactics-trainer/`);
    await click(/SHIFT LABを始める/);
    await click(/この条件でシミュレーションを始める/);
    await page.clock.runFor(1000);
    await click(/今、タック/);
    await click(/^風の振れ.*振れの向き/);
    await click(/同じ条件で最初から/);
    assert.equal(await page.locator(".play-clock strong").innerText(), "0");
    assert.match(await page.locator(".free-live-data").innerText(), /操作回数\s*0回/);
    const chart = await page.locator(".course-map").boundingBox();
    assert.ok(chart.y >= 0 && chart.y + chart.height < 844);
    await click(/中止して条件を変える/);
    await click(/← コース/);
    await click(/RACE LABを始める/);
    await click(/コーチ付き練習を始める/);
    await click(/一時停止/);
    await page.locator(".is-tack").dblclick();
    assert.match(await page.locator(".is-tack").innerText(), /1回/);
    await click(/同じ条件で最初から/);
    assert.match(await page.locator(".is-tack").innerText(), /0回/);
    await page.clock.runFor(8100);
    await page.locator(".race-coach-stop").waitFor();
  } finally {
    await browser.close();
  }
});

// Use PORT for the local preview, BROWSER=webkit for WebKit, SHOTS for an existing image directory.
// The clock only advances the application's timers. Every input goes through the rendered UI.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const url = "http://127.0.0.1:" + (process.env.PORT || 5173) + "/sailing-tactics-trainer/";
(async () => {
  const browser = await engine.launch({
    timeout: 90000,
    executablePath: engine === webkit ? process.env.WEBKIT_PATH : undefined,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 320, height: 680 },
      reducedMotion: "reduce",
    });
    await context.route("**/*", (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
    const errors = [];
    context.on("page", (p) => p.on("pageerror", (e) => errors.push(String(e))));
    await context.addInitScript(() => {
      let clock,
        id = 0;
      for (const kind of ["Interval", "Timeout"]) {
        const set = window["set" + kind],
          clear = window["clear" + kind];
        window["set" + kind] = (fn, delay, ...args) => {
          if (![720, 1000, 500, 250, 125, 2000].includes(delay)) return set(fn, delay, ...args);
          clock = { fn, once: kind === "Timeout", delay };
          return --id;
        };
        window["clear" + kind] = (n) => {
          if (n < 0 && n === id) clock = null;
          else clear(n);
        };
      }
      window.tick = () => {
        const c = clock;
        if (c?.once) clock = null;
        c?.fn();
      };
      window.rate = () => clock?.delay;
    });
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const el = (s) => page.locator(s),
      btn = (name) => page.getByRole("button", { name }),
      click = (name) => btn(name).first().click();
    const shot = async (name) => {
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
      const w = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.equal(w, 0, name);
    };
    const see = async (s, name) => {
      await el(s)
        .first()
        .evaluate((e) => e.scrollIntoView());
      await shot(name);
    };
    const answer = async (p, i) => {
      await p.locator(".answer-option").nth(i).press("Enter");
      await p.locator(".confidence-choice").first().press("Space");
      await p.locator(".diagnostic-question .primary-action").press("Enter");
    };
    const go = (t) =>
      page.waitForFunction(
        (t) => {
          const v = document.querySelector(".play-clock strong")?.textContent;
          const r = document.querySelector(".race-console__clock strong")?.textContent;
          if (
            t === "end"
              ? document.querySelector(".result-summary,.race-debrief,.free-replay")
              : (v ?? r) === String(t)
          )
            return true;
          window.tick();
          return false;
        },
        t,
        { timeout: 90000, polling: 12 },
      );
    await page.goto(url);
    await shot("home");
    const other = await context.newPage();
    other.setDefaultTimeout(90000);
    await other.goto(url + "#lesson-downwind-reversal");
    await page.bringToFront();
    const lesson = (i) =>
      el(".lesson-index li button")
        .nth(i - 1)
        .click();
    await lesson(1);
    await answer(page, 1);
    await see(".concept-visual", "ladder");
    assert.match(await el(".concept-gain").innerText(), /右艇が2.1艇身/);
    await el("#wind-angle").press("Home");
    assert.match(await el(".concept-gain").innerText(), /前後差なし/);
    await el("#wind-angle").press("End");
    await click(/図を見て、もう一度/);
    await see(".concept-visual", "retry");
    assert.match(await el(".diagram-wind-label").textContent(), /中央/);
    await answer(page, 0);
    await click(/コース一覧へ/);
    await other.bringToFront();
    await answer(other, 0);
    assert.match(await other.locator(".concept-gain").innerText(), /左艇が2.1艇身/);
    await other.locator("#wind-angle").press("Home");
    assert.equal(await other.locator(".concept-boat--active").count(), 0);
    await other.locator(".concept-visual").evaluate((e) => e.scrollIntoView());
    if (process.env.SHOTS) await other.screenshot({ path: process.env.SHOTS + "/down.png" });
    await other.close();
    await page.bringToFront();
    await page.reload();
    assert.match(await el("#training-log-title").innerText(), /2 \/ 5/);
    await see(".lesson-index", "log");
    for (const i of [3, 4]) {
      await lesson(i);
      await see(".concept-visual", "question-" + i);
      await answer(page, 0);
      await see(".answer-feedback", "feedback-" + i);
      await click(/コース一覧へ/);
    }
    await lesson(2);
    await answer(page, 0);
    await go(7);
    await shot("lesson-start");
    assert.equal(await el(".wind-history-line").evaluate((e) => e.points.length), 8);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await btn(/^再開$/).press("Enter");
    await go(39);
    await click(/一時停止/);
    assert.equal(await el(".tack-action").isEnabled(), false);
    await see(".workspace", "late");

    await click(/^再開/);
    await go("end");
    await see(".result-summary", "lesson-result");
    assert.match(await el(".result-breakdown").innerText(), /なし/);
    await click(/同じ海面でもう一度/);
    await answer(page, 0);
    await go(14);
    const heading = await el(".vessel--user g").first().getAttribute("transform");
    await el(".tack-action").dblclick();
    await go("end");
    await el(".event-chip").filter({ hasText: "あなたがタック" }).click();
    assert.match(await el(".timeline-readout").innerText(), /14秒・タック直前/);
    assert.equal(await el(".vessel--user g").first().getAttribute("transform"), heading);
    assert.equal(await el(".ghost-tracks").count(), 0);
    await see(".workspace", "lesson-replay");
    assert.doesNotMatch(await el(".event-strip").innerText(), /相手がタック|平均風向へ戻る/);
    assert.equal(await el(".result-summary").count(), 0);
    await el(".timeline-slider").press("ArrowRight");
    assert.match(await el(".timeline-readout").innerText(), /15秒/);
    assert.equal(await el(".ghost-tracks").count(), 2);
    assert.equal(await el(".result-summary").count(), 1);
    await see(".lesson-comparison", "lesson-compare");
    await click(/コース一覧へ/);
    await click(/RACE LABを始める/);
    await click(/コーチ付き練習を始める/);
    await go("−0:30");
    await shot("guided");
    assert.ok(await el(".race-transport").evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight));
    await click(/確認して再開/);
    await go("+0:00");
    assert.match(await el(".race-board__status").innerText(), /手前 0.3艇身/);
    await click(/中止して条件/);
    await click(/中級｜自分/);
    await click(/上げ潮スタート/);
    await click(/レース練習を始める/);
    await click(/^8×/);
    await page.waitForFunction(() => window.rate() === 125);
    await go("−0:10");
    assert.doesNotMatch(await el(".race-live-facts").innerText(), /次の出来事|OCS/);
    await see(".race-console", "future");
    await go("+0:00");
    await see(".race-workspace", "ocs");
    await click(/ライン下へ戻る/);
    await go("+0:22");
    const beforeTack = await el(".race-console__clock small").innerText();
    await el(".race-controls .is-tack").dblclick();
    await click(/^一時停止/);
    assert.match(await el(".race-controls .is-tack").innerText(), /1回/);
    await click(/確認して再開/);
    await go("+0:28");
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await btn(/確認して再開/).waitFor();
    assert.equal(await page.evaluate(() => window.rate()), undefined);
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await click(/確認して再開/);
    await go("end");
    await see(".race-workspace", "mark");
    assert.doesNotMatch(await el(".race-console").innerText(), /第1上マーク [0-9]位/);
    await see(".race-debrief", "score");
    assert.equal(await el(".race-metrics,.race-score-line").count(), 0);
    await el(".race-reflection button").first().click();
    await see(".race-debrief", "review");
    await page.setViewportSize({ width: 1280, height: 800 });
    await see(".race-workspace", "finish-wide");
    assert.match(await el(".race-score-line").innerText(), /再スタート/);
    await el(".race-replay-events button").filter({ hasText: "あなた：タック" }).first().click();
    await see(".race-workspace", "replay");
    assert.equal(await el(".race-console__clock small").innerText(), beforeTack);
    assert.doesNotMatch(await el(".race-replay-events").innerText(), /マーク|ゾーン/);
    assert.equal(await el(".race-debrief").count(), 0);
    await click(/1秒進める/);
    assert.match(await el(".race-score-line").innerText(), /再スタート/);
    await el(".race-end-actions button").first().click();
    await go("−0:57");
    await shot("repeat");
    await click(/中止して条件/);
    await page.setViewportSize({ width: 390, height: 844 });
    await click(/右奥のブロー/);
    await click(/右海面.*ポート/);
    await click(/レース練習を始める/);
    await go("+0:00");
    assert.match(await el(".race-board__status").innerText(), /手前 0.3艇身/);
    await see(".race-workspace", "right-start");
    await go("+0:01");
    await see(".race-console", "right-next");
    assert.doesNotMatch(await el(".race-live-facts").innerText(), /RRS 10/);
    await go("+1:16");
    await see(".race-workspace", "right-in");
    assert.match(await el(".race-board__status").innerText(), /ブロー内/);
    await go("end");
    await see(".race-workspace", "right-end");
    await click(/選ばずに集計/);
    assert.equal(await el(".race-compare").count(), 0);
    assert.match(await el(".race-score-line").innerText(), /0.6秒後/);
    await el(".race-end-actions button").first().click();
    await go("+0:48");
    await el(".race-controls .is-tack").press("Enter");
    await go("end");
    await click(/選ばずに集計/);
    assert.match(await el(".race-debrief .race-compare").innerText(), /20秒遅い/);
    await see(".race-score-line", "race-time");
    await click(/前走終了の188秒/);
    assert.equal(await el(".race-track--previous").count(), 1);
    assert.match(await el(".race-console .race-compare").innerText(), /艇身/);
    await see(".race-workspace", "race-overlay");
    await page.goto(url + "#free-sail");
    const twin = await context.newPage();
    twin.setDefaultTimeout(90000);
    await twin.goto(url + "#free-sail");
    for (const p of [page, twin]) {
      await p.bringToFront();
      await p.locator(".free-setup .primary-action").last().click();
      await p.waitForFunction(
        () => {
          if (document.querySelector(".free-replay")) return true;
          window.tick();
          return false;
        },
        null,
        { polling: 12 },
      );
      await p.getByText(p === page ? "直近1走" : "直近2走", { exact: true }).waitFor();
    }
    await twin.locator("option[value=past-1]").waitFor({ state: "attached" });
    await twin.getByRole("button", { name: "最初から再生", exact: true }).click();
    await twin.getByRole("button", { name: "停止", exact: true }).waitFor();
    await twin.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await twin.getByRole("button", { name: /^再生$/ }).waitFor();
    await twin.locator(".free-practice-progress").evaluate(e => e.scrollIntoView());
    if (process.env.SHOTS) await twin.screenshot({path:process.env.SHOTS+"/two-runs.png"});
    await twin.close();
    await page.bringToFront();
    await see(".free-practice-progress", "frozen-first");
    assert.deepEqual(errors, []);
    console.log(engine.name(), "course, race and history passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

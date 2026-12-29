// Run against npm run dev or npm run preview with Playwright on NODE_PATH.
// Set BROWSER=webkit and optionally WEBKIT_PATH for a separate WebKit install.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const test = require("node:test");

test("SHIFT LAB keeps the decision frame, filters runs and replays one comparison at a time", async () => {
  const safari = process.env.BROWSER === "webkit";
  const browser = await (safari ? webkit : chromium).launch({
    executablePath: safari ? process.env.WEBKIT_PATH : undefined,
    timeout: 90000,
  });
  const url = `http://127.0.0.1:${process.env.PORT || 5173}/sailing-tactics-trainer/`;
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(90000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.route("**/*", route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const button = name => page.getByRole("button", { name });
    const click = name => button(name).first().click();
    const capture = async name => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${process.env.BROWSER || "chromium"}-${name}.png` });
    };
    // Only advance the 1x playback timeout. Leave React rendering, input and
    // every step of the model untouched, even on a heavily loaded machine.
    await page.addInitScript(() => {
      const schedule = window.setTimeout;
      const cancel = window.clearTimeout;
      let id = 0, advance;
      window.setTimeout = (fn, delay, ...args) => {
        if (delay !== 1000) return schedule(fn, delay, ...args);
        advance = fn;
        return --id;
      };
      window.clearTimeout = key => {
        if (key === id) advance = undefined;
        else cancel(key);
      };
      window.nextSecond = () => {
        const fn = advance;
        advance = undefined;
        fn?.();
      };
    });
    const runTo = target => page.waitForFunction(t => {
      if (t === "end" ? document.querySelector(".free-replay")
        : Number(document.querySelector(".play-clock strong")?.innerText) === t) return true;
      window.nextSecond();
      return false;
    }, target, { timeout: 90000, polling: 12 });
    const start = () => click(/この条件でシミュレーションを始める/);
    const again = () => click(/同じ条件で最初から/);
    const slider = page.locator(".timeline-slider");
    const picker = page.locator(".compare-picker select");
    const live = page.locator(".tack-action");
    const wind = page.locator(".free-reason-prompt__choices button").first();
    await page.goto(url);
    await button(/SHIFT LABを始める/).press("Enter");
    await start();
    assert.equal(await live.isDisabled(), true);
    await runTo(12);
    const before = await page.locator(".free-decision-bar").innerText();
    assert.equal(await page.locator(".free-wind-strip polyline").evaluate(e => e.points.length), 13);
    await capture("live");
    await click(/一時停止/);
    await live.dblclick();
    await capture("prompt");
    await click(/操作を取り消す/);
    assert.equal(await button(/^再開$/).isVisible(), true);
    await live.press("Enter");
    await wind.press("Enter");
    assert.equal(await live.isDisabled(), true);
    await click(/^再開$/);
    await runTo(15);
    assert.equal(await live.isDisabled(), true);
    await runTo(16);
    await live.click();
    await wind.click();
    await runTo("end");
    await capture("miss");
    assert.match(await page.locator(".free-mark-result").innerText(), /62秒/);
    assert.equal(await page.locator(".trial-list button").count(), 4);
    await page.locator(".trial-list").first().getByRole("button", { name: /判断時点/ }).click();
    assert.equal(await page.locator(".free-decision-bar").innerText(), before);
    assert.match(await page.locator("h2.decision-caption").innerText(), /今回.*12秒/);
    assert.equal(await page.locator(".free-replay, .ghost-tracks").count(), 0);
    await capture("decision");
    await page.locator(".inspection-return").click();
    assert.equal(await slider.inputValue(), "12");
    await slider.press("ArrowRight");
    assert.equal(await slider.inputValue(), "13");
    await click(/1秒戻る/);
    assert.equal(await slider.inputValue(), "12");
    await page.locator(".trial-list").first().getByRole("button", { name: /4秒早く/ }).click();
    assert.equal(await slider.inputValue(), "8");
    assert.equal(await picker.inputValue(), "point-12--4");
    await picker.selectOption("none");
    assert.equal(await page.locator(".ghost-tracks").count(), 0);
    await again();
    await runTo(16);
    await live.click();
    await wind.click();
    await runTo("end");
    await page.locator("option[value=past-1]").waitFor({ state: "attached" });
    assert.equal(await picker.inputValue(), "past-1");
    assert.match(await page.locator(".chart-delta").innerText(), /5.4艇身後ろ/);
    await capture("compare");
    const map = await page.locator(".course-map").boundingBox();
    const controls = await slider.boundingBox();
    assert.ok(map.y >= 0 && controls.y + controls.height < 680);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(".free-workspace").evaluate(el => el.scrollIntoView());
    await capture("desktop");
    await page.locator(".run-comparison").evaluate(el => el.scrollIntoView());
    await capture("lead");
    await page.locator(".run-comparison").getByRole("button", { name: /差が最大/ }).click();
    assert.equal(await slider.evaluate(el => el === document.activeElement), true);
    await page.locator(".history-compare").click();
    assert.equal(await slider.inputValue(), "0");
    await click(/^再生$/);
    await page.evaluate(() => window.nextSecond());
    await page.waitForFunction(() => document.querySelector(".timeline-slider").value === "1");
    await click(/^停止$/);
    await capture("projector");
    await page.reload();
    await start();
    await runTo(20);
    await live.click();
    await wind.click();
    await runTo("end");
    await page.locator("option[value=past-2]").waitFor({ state: "attached" });
    assert.match(await page.locator(".free-mark-result").innerText(), /到達/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".free-workspace").evaluate(el => el.scrollIntoView());
    await capture("reached");
    await page.locator(".free-maneuver-lab").evaluate(el => el.scrollIntoView());
    await capture("point");
    await page.goto(url + "?v=1&leg=downwind&shift=0&leverage=2&tempo=slow&pattern=hold#free-sail");
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new Error("Storage unavailable"); };
    });
    await start();
    await runTo(1);
    await capture("close");
    await live.click();
    await wind.click();
    await runTo("end");
    await capture("downwind");
    assert.equal(await page.locator("option[value^=past-]").count(), 0);
    assert.match(await page.locator(".free-replay").innerText(), /端末に保存できません/);
    assert.equal(await page.locator(".free-shift-timing").count(), 0);
    await again();
    await runTo("end");
    await page.locator("option[value=past-1]").waitFor({ state: "attached" });
    assert.equal(await page.locator(".history-compare").count(), 1);
    await page.locator(".run-filter input").press("Space");
    assert.equal(await page.locator(".free-practice-progress__history li").count(), 4);
    await page.locator(".free-practice-progress").evaluate(el => el.scrollIntoView());
    await capture("history");

    // A → change just the wind speed → restore A. Save observations from
    // the real controls before each call, independently of the model API.
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto(url + "?v=1&leg=downwind&shift=-15&leverage=9&tempo=quick&pattern=return-past&opponent=cover#free-sail");
    const observation = () => page.evaluate(() => ({
      decision: document.querySelector(".free-decision-bar").innerText,
      readout: document.querySelector(".course-board__readout").innerText,
      wind: document.querySelector(".free-wind-strip polyline").getAttribute("points"),
      tracks: [...document.querySelectorAll(".course-map .track")].map(e => e.getAttribute("points")),
      boats: [...document.querySelectorAll(".vessel, .vessel [transform]")].map(e => e.getAttribute("transform")),
      forecast: document.querySelector(".meeting-forecast")?.getAttribute("aria-label") ?? null,
      instruments: [...document.querySelectorAll(".free-live-data dd")].slice(0, 6).map(e => e.innerText),
    }));
    const callAt = async (second, reason) => {
      await runTo(second);
      await live.click();
      const during = await observation();
      assert.equal(during.wind.split(" ").length, second + 1);
      await page.locator(".free-reason-prompt__choices button").nth(reason).click();
      return during;
    };
    const inspect = async (label, scene, shot) => {
      await button(label).press("Enter");
      await page.locator("h2.decision-caption").waitFor();
      assert.deepEqual(await observation(), scene);
      assert.equal(await page.locator(".free-replay, .ghost-tracks, .lead-chart, .chart-controls").count(), 0);
      assert.equal(await page.locator("h2.decision-caption").evaluate(e => e === document.activeElement), true);
      await capture(shot);
    };
    const back = async (second, id) => {
      await page.locator(".inspection-return").press("Enter");
      assert.equal(await slider.inputValue(), String(second));
      assert.equal(await picker.inputValue(), id);
      assert.equal(await page.locator(".ghost-tracks").count(), 1);
      assert.equal(await slider.evaluate(e => e === document.activeElement), true);
    };
    await start();
    const atSix = await callAt(6, 0);
    const at21 = await callAt(21, 1);
    assert.match(at21.readout, /20\.2艇身/);
    assert.match(at21.decision, /スターボード/);
    await callAt(55, 2);
    await runTo("end");
    await click(/^条件を変える$/);
    await click(/ゆっくり.*風の変化速度/);
    await start();
    await callAt(11, 2);
    await runTo("end");
    assert.equal(await page.locator("option[value^=past-]").count(), 0);
    assert.match(await picker.locator("option:checked").innerText(), /仮想走/);
    await page.locator(".run-filter input").press("Space");
    await page.locator(".free-practice-progress").evaluate(e => e.scrollIntoView());
    await capture("restore");
    await click(/^1走前の条件に戻す$/);
    assert.equal(await button(/すばやい.*風の変化速度/).getAttribute("aria-pressed"), "true");
    await start();
    const at29 = await callAt(29, 2);
    await runTo("end");
    await page.locator("option[value=past-2]").waitFor({ state: "attached" });
    assert.equal(await picker.inputValue(), "past-2");
    assert.equal(await page.locator("option[value^=past-]").count(), 1);
    assert.match(await page.locator(".run-comparison .run-conditions").innerText(),
      /下り.*左15°.*反対まで戻る.*すばやい.*艇間9艇身.*カバー/);
    await page.locator(".run-comparison").evaluate(e => e.scrollIntoView());
    await capture("conditions");
    await inspect(/2走前の21秒・相手/, at21, "past");
    assert.match(await page.locator("h2.decision-caption").innerText(), /根拠「相手」/);
    await back(21, "past-2");
    await capture("overlay");
    await inspect(/2走前の6秒・風の振れ/, atSix, "early");
    await back(6, "past-2");
    await inspect(/今回の29秒・マーク/, at29, "present");
    await back(29, "past-2");

    // A later decision can outlast the other run. A call on the same
    // second can also have a different reason, even after reloading.
    await page.reload();
    await start();
    await callAt(6, 2);
    const at65 = await callAt(65, 0);
    await runTo("end");
    await picker.selectOption("past-3");
    await inspect(/3走前の6秒・風の振れ/, atSix, "reloaded");
    assert.match(await page.locator("h2.decision-caption").innerText(), /根拠「風の振れ」/);
    await back(6, "past-3");
    await inspect(/今回の6秒・マーク/, atSix, "same-second");
    assert.match(await page.locator("h2.decision-caption").innerText(), /根拠「マーク」/);
    await back(6, "past-3");
    await again();
    await callAt(29, 2);
    await runTo("end");
    await page.locator("option[value=past-1]").waitFor({ state: "attached" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await inspect(/1走前の65秒・風の振れ/, at65, "late");
    await back(62, "past-1");
    await picker.selectOption("past-4");
    await inspect(/4走前の21秒・相手/, at21, "past-desktop");
    await back(21, "past-4");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

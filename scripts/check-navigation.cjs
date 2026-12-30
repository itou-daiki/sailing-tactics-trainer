// Run sequentially against the local preview. Only the 1x simulation timer is stepped.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
  const browser = await engine.launch({
    timeout: 90000, executablePath: engine === webkit ? process.env.WEBKIT_PATH : undefined,
  });
  try {
    const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(90000);
    const url = `http://127.0.0.1:${process.env.PORT || 5173}/sailing-tactics-trainer/`;
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const schedule = window.setTimeout;
      const cancel = window.clearTimeout;
      let id = 0, callback;
      window.setTimeout = (fn, delay, ...args) => {
        if (delay !== 1000) return schedule(fn, delay, ...args);
        callback = fn;
        return --id;
      };
      window.clearTimeout = key => {
        if (key === id) callback = undefined;
        else cancel(key);
      };
      window.tick = () => {
        const fn = callback;
        callback = undefined;
        fn?.();
      };
    });
    const at = t => page.waitForFunction(second => {
      if (second === "end" ? document.querySelector(".free-replay")
        : document.querySelector(".play-clock strong")?.innerText === String(second)) return true;
      window.tick();
      return false;
    }, t, { polling: 12 });
    const el = selector => page.locator(selector);
    const button = name => page.getByRole("button", { name });
    const press = name => button(name).first().press("Enter");
    const log = () => page.evaluate(() => JSON.parse(localStorage.getItem("shift-420-practice-history-v1"))?.attempts || []);
    const resize = async width => {
      await page.setViewportSize({ width, height: width === 320 ? 680 : 844 });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    };
    const shot = async name => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, name);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    };
    const visible = async selector => {
      const box = await el(selector).boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height, selector + JSON.stringify(box));
    };
    await page.goto(url);
    await press(/下り・ジャイブ/);
    await press(/4秒ずらして比較/);
    await el(".example input").press("ArrowLeft");
    assert.match(await el(".example").innerText(), /41秒/);
    assert.equal(await el(".example .ghost-tracks").count(), 1);
    await shot("example");
    const notice = await el(".example .course-notice").boundingBox();
    const legend = await el(".example .course-legend").boundingBox();
    if (notice) assert.ok(legend.y >= notice.y + notice.height);
    await press(/SHIFT LABを始める/);
    await el(".setup-heading").waitFor();
    assert.match(await el(".setup-heading").innerText(), /下り/);
    await visible(".free-setup .primary-action");
    assert.equal(await el(".free-wind-strip polyline, .ghost-tracks").count(), 0);
    const cues = () => el(".free-plan__cues button").allTextContents();
    const initialCues = await cues();
    await el("#free-plan-time").press("End");
    await press(/すばやい.*風の変化速度/);
    assert.deepEqual(await cues(), initialCues);
    await el(".drill-picker summary").press("Enter");
    await press(/下りのジャイブタイミング/);
    assert.equal(await el("#free-plan-time").inputValue(), "40");
    await el(".drill-picker summary").press("Enter");
    await el("#free-shift-angle").press("Home");
    await el("#free-leverage").press("End");
    assert.match(await el(".launch-settings").innerText(), /左18°.*艇間22艇身/s);
    await press(/この条件でシミュレーション/);
    await at(5);
    await press(/今、ジャイブ/);
    await press(/操作を取り消す/);
    await press(/中止して条件/);
    assert.match(await el(".launch-settings").innerText(), /40秒/);
    await press(/← コース/);
    assert.deepEqual(await log(), []);
    await resize(320);
    await press(/SHIFT LABを始める/);
    await visible(".free-setup .primary-action");
    await el("#free-plan-time").press("ArrowRight");
    await press(/この条件でシミュレーション/);
    const sail = async first => {
      for (const [i, second] of [first, 27, 41].entries()) {
        await at(second);
        await visible(".tack-action");
        await el(".tack-action").press("Enter");
        await visible(".free-reason-prompt__choices");
        assert.equal(await el(".free-wind-strip polyline").evaluate(line => line.points.length), second+1);
        await el(".free-reason-prompt__choices button").nth(i).press("Enter");
      }
      await at("end");
    };
    await sail(13);
    await el(".trial-list").first().getByRole("button", { name: /4秒早く/ }).tap();
    assert.match(await el(".course-legend").innerText(), /仮想9秒.*今回13秒/);
    await press(/同じ条件で最初から/);
    await sail(9);
    const picker = el(".compare-picker select");
    await el('option[value="past-1"]').waitFor({state:"attached"});
    assert.equal(await picker.inputValue(), "past-1");
    const slider = el(".timeline-slider");
    await slider.press("End");
    assert.equal(await slider.inputValue(), "59");
    for (let i=0; i<11; i++) await slider.press("ArrowLeft");
    assert.match(await el(".chart-delta").innerText(), /48秒.*1.4艇身前/);
    assert.match(await el(".run-comparison").innerText(), /3秒早い/);
    await el(".run-header h1").click();
    for (const width of [1280, 390, 320]) {
      await resize(width);
      await page.evaluate(() => window.scrollTo(0,0));
      await shot(width === 1280 ? "desk" : width === 390 ? "phone" : "narrow");
      if (width === 320) await el(".free-workspace").evaluate(e => e.scrollIntoView());
      await visible(".course-map");
      await visible(".timeline-slider");
      await visible(".free-replay-transport__buttons");
    }
    const attempts = await log();
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1].log.plannedTime, 11);
    await press(/← コース/);
    // Enter dispatches through the keyboard queue. Wait for the course navigation
    // before reloading, otherwise we might reload the simulation itself.
    await el(".course-home").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    await page.reload();
    await el(".course-home").waitFor();
    assert.deepEqual(await log(), attempts);
    await press(/直近の走りを開く/);
    await el(".free-replay").waitFor();
    assert.match(await el(".run-header").innerText(), /直近の走り/);
    assert.equal(await picker.inputValue(), "past-1");
    await press(/1走前の13秒・風の振れ/);
    assert.equal(await el(".ghost-tracks,.finish-table,.lead-chart,.free-mark-result").count(), 0);
    await shot("inspection");
    await el(".inspection-return").press("Enter");
    assert.equal(await slider.inputValue(), "13");
    await el(".analysis-detail summary").press("Enter");
    assert.match(await el(".free-plan-review").innerText(), /11秒.*9秒/s);
    assert.deepEqual(await log(), attempts);
    await press(/同じ条件で最初から/);
    await sail(13);
    await el('option[value="past-2"]').waitFor({state:"attached"});
    assert.equal(await el(".ghost-tracks").count(), 0);
    await press(/比較走は59秒で終了/);
    assert.equal(await slider.inputValue(), "59");
    assert.equal(await el(".ghost-tracks").count(), 1);
    assert.equal((await log()).length, 3);

    // Of two runs with the same setup choose the older one (9s), then
    // reproduce the newer one's inputs (13s). The two are not interchangeable.
    await resize(390);
    await press(/^条件を変える$/);
    await press(/すばやい.*風の変化速度/);
    await press(/この条件でシミュレーション/);
    await at("end");
    await el(".run-filter input").press("Space");
    await button(/^2走前の条件に戻す$/).tap();
    await press(/この条件でシミュレーション/);
    await sail(13);
    await el('option[value="past-4"]').waitFor({ state: "attached" });
    assert.equal(await picker.inputValue(), "past-3");
    const selected = el('.free-practice-progress__history [aria-current="true"]');
    assert.match(await selected.innerText(), /3走前.*比較中.*9秒・風の振れ.*27秒・相手/s);
    assert.doesNotMatch(await selected.innerText(), /根拠あり/);
    // The selected row used to keep a pale background under nearly white text.
    const playhead = await slider.inputValue();
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForFunction(value => document.documentElement.dataset.theme === value, mode);
      const ratios = await selected.evaluate(row => {
        const luminance = rgb => {
          const [r, g, b] = rgb.match(/\d+/g).map(n => Number(n) / 255)
            .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
          return .2126 * r + .7152 * g + .0722 * b;
        };
        const bg = luminance(getComputedStyle(row).backgroundColor);
        return [":scope > span", ".history-calls span", ".history-evidence"].map(selector => {
          const fg = luminance(getComputedStyle(row.querySelector(selector)).color);
          return (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05);
        });
      });
      assert.ok(ratios.every(r => r >= 4.5), mode + " history contrast: " + ratios);
      assert.equal(await picker.inputValue(), "past-3");
      assert.equal(await slider.inputValue(), playhead);
    }
    await button(/3走前の9秒・風の振れ/).tap();
    assert.equal(await el(".ghost-tracks,.finish-table,.lead-chart,.free-mark-result").count(), 0);
    await el(".inspection-return").tap();
    assert.equal(await slider.inputValue(), "9");
    const saved = await log();
    await press(/← コース/);
    await el(".course-home").waitFor();
    await page.reload();
    await press(/直近の走りを開く/);
    assert.equal(await picker.inputValue(), "past-3");
    assert.equal(await slider.inputValue(), "9");
    assert.deepEqual(await log(), saved);
    // Changing the selection is a correction, not a new run.
    await picker.selectOption("past-4");
    assert.match(await selected.innerText(), /4走前.*13秒・風の振れ/s);
    await press(/← コース/);
    await el(".course-home").waitFor();
    await press(/直近の走りを開く/);
    assert.equal(await picker.inputValue(), "past-4");
    assert.deepEqual(await log(), saved);
    assert.deepEqual(errors, []);
    console.log(engine.name(), "example, interruption, chosen run, reopening and common-time controls passed");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });

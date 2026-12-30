// Run against the local preview like check-navigation.cjs. One browser at a time.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const url = "http://127.0.0.1:" + (process.env.PORT || 5173) + "/sailing-tactics-trainer/";

(async () => {
  const browser = await engine.launch({ executablePath: engine === webkit ? process.env.WEBKIT_PATH : undefined });
  try {
    const page = await browser.newPage({ hasTouch: true, reducedMotion: "reduce", colorScheme: "light" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const el = selector => page.locator(selector);
    const toggle = el("header [data-dit-theme-toggle]");
    const painted = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const theme = async value => {
      await page.waitForFunction(expected => document.documentElement.dataset.theme === expected, value);
      await painted();
      assert.equal(await toggle.getAttribute("aria-pressed"), String(value === "dark"));
      assert.equal(await toggle.getAttribute("aria-label"), "ダークモード");
      assert.equal(await el("html").evaluate(node => getComputedStyle(node).colorScheme), value);
      // Check the built page too. The OS and the manual choice can be opposite.
      const isDark = color => Number(color.match(/\d+/)[0]) < 128;
      const background = await el("body").evaluate(node => getComputedStyle(node).backgroundColor);
      assert.equal(isDark(background), value === "dark", "page background " + background);
      const water = el(".course-map__water,.concept-water,.race-water").first();
      if (await water.count()) {
        const fill = await water.evaluate(node => getComputedStyle(node).fill);
        assert.equal(isDark(fill), value === "dark", "water " + fill);
      }
    };
    const chrome = async () => {
      assert.equal(await el("[data-dit-logo]").count(), 1);
      assert.equal(await el("[data-dit-theme-toggle]").count(), 1);
      assert.equal(await el("[data-dit-credit]").count(), 2);
      for (const tag of ["header", "footer"]) {
        const link = el(tag + " [data-dit-credit=" + tag + "]");
        assert.equal(await link.getAttribute("href"), "https://dit-lab.jp/profile/");
        assert.equal(await link.innerText(), "Created by Dit-Lab,(Daiki ITO)");
        assert.ok(await link.isVisible());
      }
      const logo = el('header a[data-dit-logo][href="https://dit-lab.jp/"] img[alt="Dit-Lab."]');
      assert.ok(await logo.evaluate(img => img.src.endsWith("/dit-lab.svg") && img.naturalWidth > 0));
      const bounds = selector => el(selector).boundingBox();
      const header = await bounds(".site-header");
      const button = await toggle.boundingBox();
      const credit = await bounds("header [data-dit-credit]");
      const title = await bounds(".brand");
      const mark = await bounds("[data-dit-logo]");
      assert.deepEqual([button.width, button.height], [44, 44]);
      assert.ok(Math.abs(button.x + button.width - header.x - header.width) < 1);
      assert.ok(mark.x === header.x && mark.x + mark.width <= title.x);
      assert.ok(credit.x === title.x && credit.y >= title.y + title.height - 1);
      assert.ok(credit.x + credit.width <= button.x && Math.abs(button.y - mark.y) < 2);
      assert.ok(await el(".site-header nav button:last-child, .back-to-course").isVisible());
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    };
    const shot = async name => {
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
    };
    await page.goto(url);
    await el(".course-home").waitFor();
    assert.equal(await el("head script").first().getAttribute("src"), new URL(url).pathname + "dit-theme.js");
    await theme("light");
    await page.emulateMedia({ colorScheme: "dark" });
    await theme("dark");
    await page.emulateMedia({ colorScheme: "light" });
    await theme("light");
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await painted();
      await chrome();
      // A viewBox alone allowed WebKit to draw the diagram over the text.
      const paths = el(".training-paths");
      const diagramsFit = await paths.locator("button").evaluateAll(buttons => buttons.map(button => {
        const diagram = button.querySelector("svg").getBoundingClientRect();
        const copy = button.querySelector("span").getBoundingClientRect();
        return diagram.width > 0 && diagram.right <= copy.left;
      }));
      assert.deepEqual(diagramsFit, [true, true]);
      await shot("light-" + width);
      await page.evaluate(() => {
        window.themeChanges = 0;
        window.addEventListener("dit-theme-change", () => window.themeChanges++);
      });
      await toggle.press("Space");
      await theme("dark");
      assert.equal(await page.evaluate(() => window.themeChanges), 1);
      assert.equal(await page.evaluate(() => localStorage.getItem("dit-lab-theme")), "dark");
      assert.ok(await toggle.evaluate(node => node.matches(":focus-visible") && getComputedStyle(node).outlineWidth !== "0px"));
      await shot("dark-" + width);
      if (process.env.SHOTS) {
        await paths.screenshot({ path: process.env.SHOTS + "/paths-" + width + ".png" });
        await page.evaluate(() => scrollTo(0, 0));
      }
      await page.reload();
      await theme("dark");
      await chrome();
      await page.emulateMedia({ colorScheme: "dark" });
      await toggle.tap();
      await theme("light");
      await page.reload();
      await theme("light");
      await page.emulateMedia({ colorScheme: "light" });
    }
    await el(".skip-link").press("Enter");
    assert.ok(await el("main").evaluate(node => node === document.activeElement && !node.querySelector("header,footer")));
    if (engine === chromium) {
      await page.keyboard.press("Tab");
      assert.ok(await el(".leg-switch button").first().evaluate(node => node === document.activeElement));
    }
    await el(".site-header nav button").first().press("Enter");
    assert.ok(await el(".lesson-index li button").first().evaluate(node => node === document.activeElement));
    await page.keyboard.press("Enter");
    await el(".answer-option").first().tap();
    await toggle.tap();
    await chrome();
    assert.equal(await el(".answer-option--selected").count(), 1);
    await el(".back-to-course").tap();
    await el(".site-header nav button").last().tap();
    await el(".race-setup").waitFor();
    await theme("dark");
    await chrome();
    await el(".back-to-course").tap();
    await el(".launch-actions .dit-action").tap();
    await el(".free-setup").waitFor();
    await chrome();
    if (engine === chromium) {
      await page.evaluate(() => document.documentElement.requestFullscreen());
      assert.equal(await toggle.isVisible(), false);
      await page.evaluate(() => document.exitFullscreen());
      await toggle.waitFor();
    }
    await page.emulateMedia({ media: "print" });
    assert.equal(await el("[data-dit-logo]:visible,[data-dit-credit]:visible,[data-dit-theme-toggle]:visible").count(), 0);
    await page.emulateMedia({ media: "screen", colorScheme: "light" });
    await page.addInitScript(() => Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage blocked", "SecurityError"); },
    }));
    await page.reload();
    await theme("light");
    await toggle.press("Enter");
    await theme("dark");
    await page.reload();
    await theme("light");
    assert.deepEqual(errors, []);
    console.log(engine.name(), "theme, header, keyboard, touch, print and storage checks passed");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

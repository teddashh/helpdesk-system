import { deskTemplates } from "../server/templates.js";
import { chromium, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";
async function testDemo(page: Page, locale: string) {
  const tw = locale === "zh-TW";
  const subject = tw ? "連線又中斷了" : "Connection dropped twice";
  const note = "Cedar <b>15:00</b>";
  const reply = tw ? "我會檢查無線基地台。" : "I’ll check the access point.";
  const initial = await page.inputValue("#question");
  assert.match(initial, tw ? /會議室/ : /meeting room/);
  await page.click("#search");
  assert.match(await page.innerText("#evidence"), /KB-014/);
  assert.match(await page.innerText("#suggestion"), tw ? /網路/ : /network/);
  await page.fill("#question", "   ");
  assert(await page.isDisabled("#search"));
  assert(await page.isHidden("#evidence"));
  assert(await page.isHidden("#draft"));
  await page.fill("#question", initial);
  await page.click("#search");
  await page.click("#draft");
  assert.equal(await page.inputValue("#subject"), initial);
  await page.fill("#subject", " ");
  assert(await page.isDisabled("#handoff"));
  await page.fill("#subject", subject);
  await page.fill("#note", note);
  await page.selectOption("#asset", "IT-2418");
  await page.click("#lang");
  assert.equal(await page.inputValue("#subject"), subject);
  assert.equal(await page.inputValue("#note"), note);
  assert.equal(await page.inputValue("#asset"), "IT-2418");
  await page.click("#lang");
  await page.click("#handoff");
  assert.equal(await page.innerText("#review .ticket-heading"), subject);
  assert((await page.innerText("#review .ticket-body")).includes(note));
  assert.match(await page.innerText("#review .linked-asset"), /IT-2418/);
  assert.match(await page.innerText("#review .citation"), /KB-014/);
  assert(await page.isHidden("#posted"));
  await page.fill("#reply", "   ");
  assert(await page.isDisabled("#approve"));
  await page.fill("#reply", reply);
  await page.click("#lang");
  assert.equal(await page.inputValue("#reply"), reply);
  await page.click("#lang");
  await page.click("#approve");
  assert.equal(await page.innerText("#posted-reply"), reply);
  await page.click("#retry");
  await page.click("#search");
  assert(await page.isVisible("#no-match"));
  assert(await page.isHidden("#evidence"));
  await page.click("#draft");
  assert.equal(await page.inputValue("#note"), "");
  await page.selectOption("#asset", "");
  await page.click("#handoff");
  assert.doesNotMatch(await page.innerText("#review"), /KB-014|IT-2418/);
  assert.doesNotMatch(await page.inputValue("#reply"), /Staff/);
  await page.click("#reset");
  assert.equal(await page.inputValue("#question"), initial);
  assert.equal(await page.inputValue("#asset"), "IT-2406");
  assert(await page.isHidden("#draft"));
  assert(await page.isHidden("#posted"));
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
}

const live = process.env.PAGES_URL;
const server = live
  ? null
  : await preview({
      root: "site",
      build: { outDir: "../dist/site" },
      preview: { host: "127.0.0.1", port: 4345 },
    });
const browser = await chromium.launch();
const errors: string[] = [];
try {
  await mkdir("test-results", { recursive: true });
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400) errors.push(res.url());
    });
    const result = await page.goto(live || server!.resolvedUrls!.local[0]);
    assert.equal(result?.status(), 200);
    const meta = (key: string) =>
      page
        .locator(
          `meta[${key.startsWith("og:") ? "property" : "name"}="${key}"]`,
        )
        .getAttribute("content");
    assert.equal(await meta("og:site_name"), "Helpdesk Helper");
    assert.equal(await meta("og:title"), await page.title());
    assert.match((await meta("description")) ?? "", /^Helpdesk Helper\b/);
    assert.equal(await meta("og:description"), await meta("description"));
    const home = "https://teddashh.github.io/helpdesk-system/";
    assert.equal(
      await page.locator('link[rel="canonical"]').getAttribute("href"),
      home,
    );
    assert.equal(await meta("og:url"), home);
    assert.equal(await meta("og:image"), home + "conversation-en.png");
    const version = "v0.4.2";
    assert.equal(
      await page.locator("footer a").getAttribute("href"),
      "https://github.com/teddashh/helpdesk-system/releases/tag/" + version,
    );
    assert.ok(
      (await page.locator("code").innerText()).includes(
        "git clone -b " + version + " ",
      ),
    );
    const decoded = new Set<string>();
    for (const locale of ["en", "zh-TW"] as const) {
      if (locale === "zh-TW") await page.click("#lang");
      assert.equal(await page.locator("html").getAttribute("lang"), locale);
      assert.equal(
        (await page.locator(".brand").textContent())?.trim(),
        "Helpdesk Helper",
      );
      assert.equal(
        await page.title(),
        "Helpdesk Helper · " +
          (locale === "en" ? "Service workspaces" : "服務工作區"),
      );
      if (width === 390) {
        await page.setViewportSize({ width: 320, height: 900 });
        assert(
          await page
            .locator("nav .brand")
            .evaluate(
              (brand) =>
                brand.clientHeight < 44 &&
                document.documentElement.scrollWidth <= innerWidth,
            ),
          "Keep the brand on one line in the narrow header",
        );
        await page.setViewportSize({ width, height: 900 });
      }
      await testDemo(page, locale);
      const catalog = deskTemplates(locale);
      const picker = page.locator("#workspace");
      assert.deepEqual(
        (await picker.locator("option").allTextContents()).sort(),
        Object.values(catalog)
          .map((entry) => entry.name)
          .sort(),
      );
      for (const [id, template] of Object.entries(catalog)) {
        await picker.selectOption(id);
        assert.equal(
          await page.locator("#prefix").textContent(),
          template.prefix,
        );
        assert.deepEqual(
          await page.locator("#forms summary").allTextContents(),
          template.forms.map((form) => form.name),
        );
        for (const [index, form] of template.forms.entries()) {
          const details = page.locator("#forms details").nth(index);
          if (index) await details.locator("summary").click();
          assert.equal(
            await details.locator("p").innerText(),
            form.description,
          );
          assert.deepEqual(
            await details.locator("li span").allTextContents(),
            form.fields.map(
              (field) => field.title + (field.required ? " *" : ""),
            ),
          );
          assert.deepEqual(
            await details.locator("li small").allTextContents(),
            form.fields
              .filter((field) => field.choices.length)
              .map((field) => field.choices.join(" · ")),
          );
        }
        assert.equal(await page.locator("#empty").isVisible(), id === "custom");
        assert.equal(
          await page.locator("#external").isVisible(),
          id === "support",
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
        );
      }
      await picker.selectOption("support");
      await page.click("#lang");
      assert.equal(await picker.inputValue(), "support");
      await page.click("#lang");
      await picker.selectOption("facilities");
      await page.click('[data-key="workspaces"]');
      await page.click("#next");
      assert.equal(
        await page
          .locator('#steps [aria-pressed="true"]')
          .getAttribute("data-key"),
        "queue",
      );
      await page.click("#next");
      assert.equal(
        await page.locator('[aria-pressed="true"]').getAttribute("data-key"),
        "incident",
      );
      await page.click("#previous");
      assert.equal(
        await page.locator('[aria-pressed="true"]').getAttribute("data-key"),
        "queue",
      );
      await page.locator('[data-key="queue"]').press("ArrowLeft");
      assert.equal(
        await page.locator('[aria-pressed="true"]').getAttribute("data-key"),
        "workspaces",
      );
      await page.locator('[data-key="workspaces"]').press("ArrowLeft");
      assert.equal(
        await page.locator('[aria-pressed="true"]').getAttribute("data-key"),
        "reports",
      );
      for (const key of ["incident", "files", "discrepancies"]) {
        await page.click('[data-preview="' + key + '"]');
        assert.equal(
          await page.locator('[aria-pressed="true"]').getAttribute("data-key"),
          key,
        );
      }
      for (const key of [
        "workspaces",
        "queue",
        "incident",
        "customers",
        "files",
        "discrepancies",
        "new",
        "conversation",
        "assistant",
        "people",
        "licenses",
        "device",
        "inventory",
        "inbox",
        "portal",
        "policy",
        "settings",
        "limits",
        "reports",
      ]) {
        await page.click('[data-key="' + key + '"]');
        await page
          .locator("#screen")
          .evaluate((img: HTMLImageElement) => img.decode());
        const source = await page.locator("#screen").getAttribute("src");
        assert.equal(
          await page.locator("#expand").getAttribute("href"),
          source,
        );
        assert.equal(await page.locator("#zoom").getAttribute("href"), source);
        assert.equal(
          await page.locator("#screen").getAttribute("alt"),
          await page.locator("#caption").innerText(),
        );
        assert.equal(
          await page
            .locator('[data-key="' + key + '"]')
            .getAttribute("aria-pressed"),
          "true",
        );
        assert.ok(
          await page.locator("#steps").evaluate((bar) => {
            const bounds = bar.getBoundingClientRect();
            const selected = bar
              .querySelector("[aria-pressed=true]")!
              .getBoundingClientRect();
            return (
              selected.left >= bounds.left - 1 &&
              selected.right <= bounds.right + 1
            );
          }),
          "Visible active view " + key + " at " + width,
        );
        decoded.add(key + "-" + locale);
        assert.ok(
          (await page.locator("#screen").getAttribute("src"))?.endsWith(
            key + "-" + locale + ".png",
          ),
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
        );
        if (key === "workspaces")
          await page.screenshot({
            path: "test-results/site-" + width + "-" + locale + ".png",
            fullPage: true,
          });
      }
    }
    assert.equal(decoded.size, 2 * (await page.locator("[data-key]").count()));
    await page.locator("#copy").click();
    assert.match(await page.locator("#copy").innerText(), /複製/);
    assert.ok(
      await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'),
        ).every((a) => !!document.querySelector(a.hash)),
      ),
    );
    await page.click("#lang");
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    assert.equal(await page.locator("#copy").innerText(), "Copy");
    await page.close();
    console.log(
      "PASS",
      width,
      "both languages,",
      decoded.size,
      "screenshots, install actions",
    );
  }
  if (!live) {
    const offline = await browser.newPage({
      offline: true,
      reducedMotion: "reduce",
      viewport: { width: 768, height: 900 },
    });
    offline.on("pageerror", (error) => errors.push(error.message));
    offline.on("request", (request) => {
      if (!request.url().startsWith("file:")) errors.push(request.url());
    });
    await offline.goto(pathToFileURL("dist/site/index.html").href);
    await testDemo(offline, "en");
    await offline.click("#lang");
    await testDemo(offline, "zh-TW");
    await offline.close();
    console.log(
      "PASS offline file tour and demo, both languages, no network requests",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server?.close();
}

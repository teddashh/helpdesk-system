import { deskTemplates } from "../server/templates.js";
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { mkdir } from "node:fs/promises";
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
    const version = "v0.3.0";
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
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server?.close();
}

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
    const result = await page.goto(live || "http://127.0.0.1:4345/");
    assert.equal(result?.status(), 200);
    const decoded = new Set<string>();
    for (const locale of ["en", "zh-TW"]) {
      if (locale === "zh-TW") await page.click("#lang");
      for (const key of [
        "queue",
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
        if (key === "queue")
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

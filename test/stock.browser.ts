import { chromium, type Page } from "@playwright/test";
import { Pool } from "pg";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const url = new URL(process.env.TEST_DATABASE_URL || "");
assert.ok(url.pathname.endsWith("_test"));
const db = new Pool({ connectionString: url.href });
const schema = "stock_e2e_" + randomUUID().replaceAll("-", "");
const port = Number(process.env.STOCK_TEST_PORT || 3661);
const host = "http://127.0.0.1:" + port;
const password = randomUUID();
const email = "agent@example.org";
await db.query("create schema " + schema);
url.searchParams.set("options", "-c search_path=" + schema);
const child = spawn(process.execPath, ["dist/server/main.js"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: String(port),
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    DATABASE_URL: url.href,
    SMTP_HOST: "",
    PUBLIC_URL: host,
    HOST: "127.0.0.1",
  },
});
const browser = await chromium.launch();
const dir = "test-results";
const errors: string[] = [];
async function shot(page: Page, label: string) {
  await page.screenshot({ path: dir + "/" + label + ".png", fullPage: true });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
    false,
    "Overflow " + label,
  );
}
try {
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < 80; i++) {
    if ((await fetch(host + "/healthz").catch(() => null))?.ok) break;
    assert.equal(child.exitCode, null);
    await delay(250);
  }
  for (const width of [1440, 768, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(30000);
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().endsWith("/api/me"))
        errors.push(res.status() + " " + res.url());
    });
    const input = (key: string) => page.locator('[name="' + key + '"]');
    const submit = () =>
      page.locator("form button[type=submit]").last().click();
    const navigate = async (path: string) => {
      await page.goto(host + "/#" + path);
    };
    try {
      await page.goto(host);
      await page.locator("input[type=email]").fill(email);
      await page.locator("input[type=password]").fill(password);
      await submit();
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const dialog = page.locator("dialog");
      const confirm = async (name: string) => {
        await dialog.getByRole("button", { name, exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
      };
      await page
        .locator('nav a[href="#assets"]')
        .waitFor({ state: "attached" });
      await navigate("assets?view=catalog");
      await button("New entry").click();
      await dialog.locator("[name=name]").fill("CAD " + width);
      await button("Add field").click();
      await dialog.getByLabel("Field name").fill("Hostname");
      await dialog.getByLabel("Required").check();
      await confirm("Save entry");
      await page.getByText("CAD " + width, { exact: true }).waitFor();
      await navigate("assets/new");
      await input("tag").fill("DESIGN-" + width);
      await input("name").fill("Studio suite");
      await input("kind").selectOption("License");
      await input("model").fill("CAD " + width);
      await input("model_field_0").fill("workstation");
      await input("quantity").fill("3");
      await page.locator(".stock-finance summary").click();
      await input("purchase_cost").fill("400");
      await input("purchase_date").fill("2011-01-01");
      await input("depreciation_months").fill("48");
      await input("expiration_date").fill(
        new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10),
      );
      await button("Create asset").click();
      await page.waitForURL(/#assets\/\d+$/);
      await button("Seats").click();
      await page.waitForURL(/tab=seats/);
      await page.reload();
      await page
        .locator('.stock-tabs button[aria-pressed="true"]')
        .filter({ hasText: "Seats" })
        .waitFor();
      await button("Check out").first().click();
      await input("user_id").selectOption({ index: 1 });
      await confirm("Check out");
      await button("Check in").waitFor();
      await shot(page, "seats-" + width);
      await button("Check in").click();
      await confirm("Check in");
      await button("Check in").waitFor({ state: "hidden" });
      await button("Maintenance").click();
      await button("Log service").click();
      await dialog.locator("[name=name]").fill("Repair test");
      await input("cost").fill("4.50");
      await confirm("Save service");
      await page.getByText("Repair test", { exact: true }).waitFor();
      await button("Files").click();
      await input("document").setInputFiles({
        name: "Invoice.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Invoice"),
      });
      await button("Upload").click();
      await page.getByRole("link", { name: "Invoice.txt" }).waitFor();
      await button("Lifecycle").click();
      await page.locator("dd").getByText("4.50", { exact: true }).waitFor();
      await navigate("assets");
      await page
        .locator(".stock-totals button")
        .filter({ hasText: "License" })
        .click();
      await page.waitForURL(/kind=License/);
      await page
        .locator('nav a[href="#assets?kind=License"][aria-current=page]')
        .waitFor({ state: "attached" });
      await page
        .locator(".stock-totals button")
        .filter({ hasText: "All types" })
        .click();
      await page.waitForURL(/#assets$/);
      const tag = "DESIGN-" + width;
      await page.getByRole("checkbox", { name: tag, exact: true }).check();
      await button("Bulk actions (1)").click();
      await input("audit").check();
      await input("location").fill("Studio " + width);
      await confirm("Apply changes");
      await page.getByText("Studio " + width, { exact: true }).waitFor();
      assert.equal(
        await page
          .getByRole("checkbox", { name: "Select page", exact: true })
          .count(),
        1,
      );
      await shot(page, "catalogue-" + width);
      await page.locator('a[href="#assets?view=reports"]').click();
      await page
        .locator(".list-item strong")
        .getByText(tag, { exact: true })
        .waitFor();
      await shot(page, "alerts-" + width);
      console.log(
        "PASS",
        width,
        "directory, custom model, seat checkout, check-in, service, file, depreciation, bulk audit, alerts",
      );
    } catch (e) {
      await page.screenshot({ path: dir + "/failure.png", fullPage: true });
      console.error(
        (await page.locator("body").innerText()).slice(-600),
        errors,
      );
      throw e;
    } finally {
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
  await db.query("drop schema " + schema + " cascade");
  await db.end();
}

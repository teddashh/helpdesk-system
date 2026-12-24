import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import files from "@fastify/static";
import { resolve } from "node:path";
import { Pool } from "pg";
import { buildApp } from "../server/app.js";
import { attachRuntime } from "../server/runtime.js";
const url = process.env.TEST_DATABASE_URL;
assert(url && new URL(url).pathname.endsWith("_test"));
const schema = "coord_" + crypto.randomUUID().replaceAll("-", "");
const db = new Pool({
  connectionString: url,
  options: "-c search_path=" + schema,
});
await db.query("create schema " + schema);
const account = { email: "admin@example.test", password: crypto.randomUUID() };
const app = await buildApp(db, account);
await attachRuntime(app, db);
await app.register(files, {
  root: resolve(process.env.DESK_BROWSER_ROOT || "dist/web"),
  list: false,
  redirect: false,
});
const host = await app.listen({ port: 0, host: "127.0.0.1" });
const browser = await chromium.launch();
try {
  await db.query(
    "insert into tickets(subject,requester_id,assignee_id) values ('Printer',1,1),('Plotter',1,1)",
  );
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().endsWith("/api/me"))
      errors.push(r.status() + " " + r.url());
  });
  await page.goto(host);
  await page.locator("input[type=email]").fill(account.email);
  await page.locator("input[type=password]").fill(account.password);
  await page.locator("form button[type=submit]").last().click();
  const click = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" }).click();
  await page.locator("tbody").getByText("Plotter").waitFor();
  await click("Filters");
  await click("Saved views");
  await page.getByLabel("View name").fill("Operations");
  await click("Save current view");
  await page.locator("dialog").waitFor({ state: "hidden" });
  await click("Saved views");
  await click("Operations");
  await page
    .getByRole("checkbox", { name: "Select page", exact: true })
    .check();
  await click("Major incident");
  await page.getByLabel("Internal title").fill("Spooler outage");
  await click("Link tickets");
  await page.getByText(/Linked to incident/).waitFor();
  await page.locator("tbody").getByText("Plotter").click();
  await click(/^Team · #/);
  await page.locator('textarea[name="cause"]').fill("Private diagnosis");
  await page.getByLabel(/Post a public update/).check();
  await page
    .locator('textarea[name="publicMessage"]')
    .fill("Recovery in progress");
  await click(/^Send separate replies/);
  await page.getByText("Recovery in progress", { exact: true }).waitFor();
  await page.goto(host + "/#tickets");
  const search = page.getByRole("searchbox", { name: "Search tickets" });
  await search.fill("Recovery");
  await page.locator('tbody a[href*="?message="]').first().waitFor();
  await page.locator('tbody a[href*="?message="]').first().click();
  await page.locator('[id^="message-"]').first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await click(/^Team · #/);
  await page.getByRole("dialog").waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await click("Follow updates");
  await page.locator("dialog").waitFor({ state: "hidden" });
  assert.equal(
    (
      await db.query(
        "select count(*)::int n from messages where body='Recovery in progress'",
      )
    ).rows[0].n,
    2,
  );
  assert.equal(
    (await db.query("select count(*)::int n from desk_watches")).rows[0].n,
    1,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Saved views, bulk incident, public updates, message links and mobile watch passed",
  );
} finally {
  await browser.close();
  await db.query("drop schema " + schema + " cascade");
  await app.close();
}

import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import files from "@fastify/static";
import { Pool } from "pg";
import { buildApp } from "../server/app.js";
import { attachRuntime } from "../server/runtime.js";

const url = process.env.TEST_DATABASE_URL;
assert(url && new URL(url).pathname.endsWith("_test"));
const schema = "desks_ui_" + crypto.randomUUID().replaceAll("-", "");
const db = new Pool({
  connectionString: url,
  options: "-c search_path=" + schema,
});
const admin = { email: "admin@example.test", password: crypto.randomUUID() };
const employee = {
  email: "employee@example.test",
  password: crypto.randomUUID(),
};
const wide = { width: 1440, height: 900 };
const narrow = { width: 390, height: 844 };
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true });
const errors: string[] = [];
let revoked = false;
const browser = await chromium.launch();
await db.query("create schema " + schema);
const app = await buildApp(db, admin);

async function snapshot(page: Page, name: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "horizontal overflow on " + name,
  );
  if (process.env.DESK_SCREENSHOTS)
    await page.screenshot({
      path: resolve(process.env.DESK_SCREENSHOTS, name + ".png"),
      fullPage: true,
    });
}
async function login(
  host: string,
  account: typeof admin,
  viewport: typeof wide,
) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("response", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.status() < 400 || (r.status() === 401 && path === "/api/me")) return;
    if (revoked && r.status() === 403 && path.startsWith("/d/2/api/")) return;
    errors.push(r.status() + " " + path);
  });
  await page.goto(host);
  await page.locator("input[type=email]").fill(account.email);
  await page.locator("input[type=password]").fill(account.password);
  await page.locator("form button[type=submit]").last().click();
  await page.locator(".space-switch").waitFor({ state: "attached" });
  return page;
}
try {
  await attachRuntime(app, db);
  await app.register(files, {
    root: resolve(process.env.DESK_BROWSER_ROOT || "dist/web"),
    list: false,
    redirect: false,
  });
  const host = await app.listen({ port: 0, host: "127.0.0.1" });
  const owner = await login(host, admin, wide);
  await button(owner, "Switch workspace").click();
  await link(owner, "Manage workspaces").click();
  await link(owner, "Configure").click();
  const initialize = owner.getByLabel(
    "Start with a template and publish its forms",
  );
  await initialize.check();
  await owner
    .getByRole("combobox", { name: "Template" })
    .selectOption("facilities");
  assert(!(await owner.locator("input[name=inventory]").isChecked()));
  await Promise.all([
    owner.waitForResponse(
      (r) => r.url().endsWith("/api/desks/1/initialize") && r.status() === 200,
    ),
    button(owner, "Apply template").click(),
  ]);
  await owner.getByLabel("Portal URL").waitFor();
  assert.equal(await initialize.count(), 0);
  assert.equal(
    (await (await owner.request.get(host + "/api/portal/catalog")).json())
      .length,
    2,
  );
  const result = await owner.request.post(host + "/api/users", {
    data: { ...employee, name: "Casey Reed", role: "requester" },
  });
  assert(result.ok(), await result.text());
  const member = await login(host, employee, narrow);
  await button(owner, "Switch workspace").click();
  await link(owner, "New workspace").click();
  await owner.waitForURL(host + "/#settings/desks/new");
  await owner.getByRole("combobox", { name: "Template" }).selectOption("hr");
  const subject = "Payroll or benefits question";
  await owner.getByText(subject, { exact: true }).waitFor();
  assert.equal(await owner.getByLabel("Ticket prefix").inputValue(), "HR");
  assert(!(await owner.locator("input[name=inventory]").isChecked()));
  await owner.locator("input[name=knowledge]").uncheck();
  await owner.getByLabel("Workspace name").fill("People services");
  await snapshot(owner, "new-hr");
  await owner.setViewportSize(narrow);
  await snapshot(owner, "new-hr-mobile");
  await button(owner, "Create workspace").click();
  await owner.getByLabel("Account email").waitFor();
  const portal = host + "/?desk=2#portal";
  assert.equal(await owner.getByLabel("Portal URL").inputValue(), portal);
  assert.equal((await member.request.get(host + "/d/2/api/me")).status(), 403);
  await owner.getByLabel("Account email").fill(employee.email);
  await owner.getByLabel("Workspace role").selectOption("requester");
  await button(owner, "Grant access").click();
  const row = owner
    .locator(".space-person")
    .filter({ hasText: employee.email });
  await row.waitFor();
  await snapshot(owner, "members-mobile");
  await owner.setViewportSize(wide);
  await snapshot(owner, "members");
  await member.evaluate(() => sessionStorage.setItem("desk.draft", "private"));
  await button(member, "Menu").click();
  await button(member, "Switch workspace").click();
  const target = member
    .getByRole("dialog")
    .getByRole("link", { name: /People services/ });
  await target.waitFor();
  assert.equal(await link(member, "Manage workspaces").count(), 0);
  await snapshot(member, "switch-mobile");
  await target.click();
  await member.waitForURL(host + "/?desk=2");
  await member.locator(".space-switch").waitFor({ state: "attached" });
  assert.equal(
    await member.evaluate(() => sessionStorage.getItem("desk.draft")),
    null,
  );
  assert.equal(
    await member.evaluate(() => sessionStorage.getItem("desk.actor")),
    "2:requester:2",
  );
  await member.goto(host + "/?desk=2&launch=services");
  await member.waitForURL(portal);
  const service = member.getByRole("article").filter({ hasText: subject });
  await service.waitFor();
  assert.equal(
    await member
      .locator(
        'a[href^="#assets"],a[href^="#articles"],a[href="#portal/equipment"],a[href^="#settings"]',
      )
      .count(),
    0,
  );
  for (const path of ["articles", "assets", "desks/2/members"])
    assert.equal(
      (await member.request.get(host + "/d/2/api/" + path)).status(),
      403,
      path,
    );
  await snapshot(member, "portal-mobile");
  await service.getByRole("button", { name: "Start request" }).click();
  await member.getByLabel("Topic").selectOption("Benefits");
  const question = "When does enrollment open?";
  await member.getByLabel("Brief question").fill(question);
  await button(member, "Submit ticket").click();
  await member.waitForURL(host + "/?desk=2#tickets/1");
  await member.getByText(question, { exact: false }).first().waitFor();
  await member.reload();
  await member.getByText(question, { exact: false }).first().waitFor();
  assert((await member.locator("body").innerText()).includes("#HR-1"));
  await snapshot(member, "ticket-mobile");
  assert.equal((await db.query("select * from tickets")).rowCount, 0);
  await owner.goto(host + "/?desk=2#tickets/1");
  await owner.getByText(question, { exact: false }).first().waitFor();
  await snapshot(owner, "hr-ticket");
  await owner.goto(host + "/#settings/desks/2");
  await row.getByRole("button", { name: "Edit access" }).click();
  await owner.getByRole("dialog").getByLabel("Workspace role").selectOption("");
  revoked = true;
  await button(owner, "Save access").click();
  await row.waitFor({ state: "detached" });
  await link(member, "Back to the primary workspace").waitFor();
  assert.equal(await member.getByText(question, { exact: false }).count(), 0);
  assert.equal(
    (await member.request.get(host + "/d/2/api/tickets/1")).status(),
    403,
  );
  await link(member, "Back to the primary workspace").click();
  await button(member, "Menu").click();
  await button(member, "Switch workspace").click();
  await member.locator(".space-choice").waitFor();
  assert.equal(await member.locator(".space-choice").count(), 1);
  assert.deepEqual(errors, []);
  console.log(
    "HR provisioning, isolated access, desktop and mobile portal, ticket persistence and revocation passed",
  );
} catch (error) {
  for (const page of browser.contexts().flatMap((c) => c.pages())) {
    console.error(
      page.url(),
      await page
        .locator("body")
        .innerText()
        .catch(() => ""),
      errors,
    );
  }
  throw error;
} finally {
  await browser.close();
  try {
    const { rows } = await db.query<{ namespace: string }>(
      "select namespace from service_desks where id>1",
    );
    for (const { namespace } of rows) {
      assert.match(namespace, /^service_[a-f0-9]{32}$/);
      await db.query("drop schema " + namespace + " cascade");
    }
    await db.query("drop schema " + schema + " cascade");
  } finally {
    await app.close();
  }
}

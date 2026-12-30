import { chromium, type Page } from "@playwright/test";
import { Pool } from "pg";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const url = new URL(process.env.TEST_DATABASE_URL || "");
assert.ok(url.pathname.endsWith("_test"));
const db = new Pool({ connectionString: url.href });
const schema = "portal_ui_" + randomUUID().replaceAll("-", "");
const port = process.env.TEST_PORT || "3468";
const host = "http://127.0.0.1:" + port;
const password = randomUUID();
const adminEmail = "admin@example.org";
const employeeEmail = "employee@example.org";
await db.query("create schema " + schema);
url.searchParams.set("options", "-c search_path=" + schema);
const child = spawn(process.execPath, ["dist/server/main.js"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: port,
    ADMIN_EMAIL: adminEmail,
    ADMIN_PASSWORD: password,
    DATABASE_URL: url.href,
    SMTP_HOST: "",
    PUBLIC_URL: host,
    HOST: "127.0.0.1",
  },
});
const errors: string[] = [];
const browser = await chromium.launch();
async function login(email: string, width: number) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(18000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().endsWith("/api/me"))
      errors.push(res.status() + " " + res.url());
  });
  await page.goto(host + "/#portal");
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(password);
  await page.locator("button[type=submit]").click();
  await page.locator(".portal-tabs").waitFor();
  return page;
}
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) =>
  page.locator('.portal-tabs a[href="#portal/' + name + '"]').click();
const snapshot = async (page: Page, label: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/" + label + ".png",
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
    "overflow " + label,
  );
};
try {
  await mkdir("test-results", { recursive: true });
  for (let i = 0; i < 100; i++) {
    if ((await fetch(host + "/healthz").catch(() => null))?.ok) break;
    assert.equal(child.exitCode, null);
    await delay(250);
  }
  const admin = await login(adminEmail, 1440);
  const request = admin.context().request;
  const add = async (path: string, data: object) => {
    const r = await request.post(host + "/api/" + path, { data });
    assert.ok(r.ok(), path + " " + r.status());
    return r.json();
  };
  await add("users", {
    name: "Morgan Lee",
    email: employeeEmail,
    role: "requester",
    password,
  });
  const asset = await add("assets", {
    name: "Conference laptop",
    tag: "LT-020",
    model: "T14",
  });
  await button(admin, "New service").click();
  await admin.getByLabel("Service name").fill("Remote access");
  await admin
    .getByLabel("Description")
    .fill("Request secure access for your team.");
  await admin.getByLabel("Field label 1").fill("Team");
  await admin.getByLabel("Publish to employees").check();
  await button(admin, "Save service").click();
  await button(admin, "Start request").waitFor();
  await snapshot(admin, "portal-admin");
  const member = await login(employeeEmail, 390);
  await button(member, "Start request").click();
  await member.locator("[name=answer0]").fill("Operations");
  await button(member, "Submit ticket").click();
  await member.waitForURL(/#tickets\/\d+$/);
  await member
    .getByText("Team — Operations", { exact: true })
    .first()
    .waitFor();
  const ticket = member.url().split("/").at(-1);
  const details = await (
    await request.get(host + "/api/tickets/" + ticket)
  ).json();
  const closed = await request.patch(host + "/api/tickets/" + ticket, {
    data: { status: "Resolved", version: details.version, asset_id: asset.id },
  });
  assert.ok(closed.ok(), "resolve ticket");
  await member.goto(host + "/#portal/feedback");
  await button(member, "Rate service").click();
  await member.locator('[name=score][value="5"]').check();
  await button(member, "Submit rating").click();
  await button(member, "Edit rating").waitFor();
  await snapshot(member, "portal-rating");
  await tab(admin, "equipment");
  await button(admin, "Publish").click();
  await button(admin, "Unpublish").waitFor();
  await tab(member, "equipment");
  await button(member, "Request one").click();
  await member.locator("textarea[name=note]").fill("Training session");
  await button(member, "Request one").last().click();
  await button(member, "Withdraw").waitFor();
  await tab(admin, "requests");
  await button(admin, "Approve and check out").click();
  await admin.locator("dialog button.primary").click();
  await admin.getByText("Approved", { exact: true }).last().waitFor();
  await tab(member, "receipts");
  await button(member, "Sign receipt").click();
  await member.getByRole("checkbox").check();
  await member.locator("input[name=signature]").fill("Morgan Lee");
  await member.locator("dialog button.primary").click();
  await member.getByText("Morgan Lee × 1", { exact: false }).waitFor();
  await snapshot(member, "portal-receipt");
  await admin.goto(host + "/#settings");
  await admin.locator('a[href="#settings/organization"]').click();
  await button(admin, "New unit").click();
  await admin.locator("dialog [name=name]").fill("Operations");
  await admin.locator("dialog button.primary").click();
  await admin.locator("p").filter({ hasText: "Operations" }).first().waitFor();
  await admin.goto(host + "/#articles");
  await button(admin, "New article").click();
  await admin.locator("dialog [name=title]").fill("Device setup");
  await admin.locator("dialog [name=stage]").selectOption("published");
  await admin.locator("dialog [name=internal]").uncheck();
  await admin
    .locator("dialog [name=body]")
    .fill("Contact the service desk for a setup appointment.");
  await admin.locator("dialog button.primary").click();
  await admin.locator("summary").filter({ hasText: "Device setup" }).waitFor();
  await member.goto(host + "/#articles");
  await member.locator("summary").filter({ hasText: "Device setup" }).click();
  await button(member, "Yes").click();
  await member
    .locator("button[aria-pressed=true]")
    .filter({ hasText: "Yes" })
    .waitFor();
  await snapshot(member, "portal-article");
  const kb = member.getByRole("textbox", { name: "Ask knowledge base" });
  await kb.fill("Device setup help");
  await kb.press("Enter");
  await member
    .locator("[role=status]")
    .filter({ hasText: "setup appointment" })
    .waitFor();
  await kb.fill("What about mornings?");
  await kb.press("Enter");
  await member
    .getByText("Device setup help", { exact: true })
    .first()
    .waitFor();
  await button(member, "Create ticket from questions").click();
  assert.equal(
    await member.locator("[name=subject]").inputValue(),
    "Device setup help",
  );
  assert.equal(
    await member.locator("textarea[name=body]").inputValue(),
    "Device setup help\n\nWhat about mornings?",
  );
  await member.reload();
  assert.equal(await member.locator("textarea[name=body]").inputValue(), "");
  await member.goto(host + "/#portal");
  await member.evaluate(() => localStorage.setItem("relay.locale", "zh-TW"));
  await member.reload();
  await button(member, "提出申請").waitFor();
  await snapshot(member, "portal-zh");
  await admin.goto(host + "/#reports");
  await admin.getByLabel("Period", { exact: true }).selectOption("7");
  await admin.locator("select[name=failure]").selectOption("true");
  await button(admin, "Save").click();
  await admin
    .getByText("Confirmed failures 1 / 1", { exact: false })
    .first()
    .waitFor();
  const exported = admin.waitForEvent("download");
  await button(admin, "Workload CSV").click();
  const file = await exported;
  assert.equal(file.suggestedFilename(), "service-workload.csv");
  const stream = await file.createReadStream();
  const rows: string[] = [];
  for await (const chunk of stream) rows.push(chunk.toString());
  assert.match(rows.join(""), /Satisfaction/);
  assert.match(rows.join(""), /"1","1"/);
  await file.delete();
  await snapshot(admin, "portal-reports");
  await admin.setViewportSize({ width: 390, height: 844 });
  await snapshot(admin, "portal-reports-mobile");
  await admin.setViewportSize({ width: 1440, height: 900 });
  await member.evaluate(() => localStorage.setItem("relay.locale", "en"));
  await member.reload();
  // Keep a useful source from the first turn when the next question has no answer.
  await kb.fill("Device setup help");
  await kb.press("Enter");
  const answer = member
    .getByRole("status")
    .filter({ hasText: "setup appointment" });
  const citation = await answer
    .getByRole("link", { name: /Device setup/ })
    .getAttribute("href");
  assert.ok(citation);
  const source = citation.split("&")[0];
  const question = "Can a technician visit our warehouse on Saturday?";
  await kb.fill(question);
  await kb.press("Enter");
  await member
    .getByRole("status")
    .filter({ hasText: "Insufficient evidence" })
    .waitFor();
  for (const width of [390, 768, 1440]) {
    await member.setViewportSize({ width, height: 900 });
    await snapshot(member, "portal-assistant-" + width);
  }
  await member.setViewportSize({ width: 390, height: 900 });
  await button(member, "Create ticket from questions").click();
  const draft = member.locator("textarea[name=body]");
  assert.equal(await draft.inputValue(), "Device setup help\n\n" + question);
  const subject = "Weekend setup at the warehouse";
  const edited = question + " We need two laptops ready by noon.";
  await member.locator("[name=subject]").fill(subject);
  await draft.fill(edited);
  await member.getByLabel(/Share handoff reason and source references/).check();
  await snapshot(member, "portal-handoff-draft-390");
  await button(member, "Create ticket").click();
  await member.waitForURL(/#tickets\/\d+$/);
  const created = (
    await (await request.get(host + "/api/tickets")).json()
  ).filter((row: { subject: string }) => row.subject === subject);
  assert.equal(created.length, 1);
  assert.equal(created[0].body, edited);
  await admin.goto(host + "/#tickets/" + created[0].id);
  await admin.locator(".timeline").getByText(edited, { exact: true }).waitFor();
  const handoff = admin
    .locator("aside")
    .filter({ hasText: "Assistant handoff" });
  await handoff.getByText("Insufficient evidence", { exact: true }).waitFor();
  const reference = handoff.getByRole("link", { name: /KB #.* · v1 · Line 1/ });
  assert.equal(await reference.getAttribute("href"), source);
  const articlePage = admin.waitForEvent("popup");
  await reference.click();
  const article = await articlePage;
  await article
    .locator("details[open] .prose")
    .filter({ hasText: "setup appointment" })
    .waitFor();
  await article.close();
  const reply = "Saturday is confirmed. A technician will arrive at 9 am.";
  await admin.getByLabel("Public reply", { exact: true }).fill(reply);
  await snapshot(admin, "portal-handoff-staff-1440");
  await button(admin, "Send reply").click();
  await member.locator(".timeline").getByText(reply, { exact: true }).waitFor();
  await snapshot(member, "portal-handoff-reply-390");
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.evaluate(() => {
    sessionStorage.setItem(
      "desk.tabs",
      JSON.stringify([{ id: 9, subject: "confidential case" }]),
    );
    sessionStorage.setItem("desk.reply.1.9", "confidential draft");
  });
  await admin.context().addCookies(await member.context().cookies());
  await admin.goto(host + "/?switch#portal");
  await admin.locator(".portal-tabs").waitFor();
  assert.equal(
    await admin.evaluate(() => sessionStorage.getItem("desk.tabs")),
    null,
  );
  assert.equal(
    await admin.evaluate(() => sessionStorage.getItem("desk.reply.1.9")),
    null,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS employee portal, catalog, ticket, rating, equipment approval, receipt, organization, knowledge vote, reporting, CSV and assistant handoff",
  );
} finally {
  await browser.close();
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
  await db.query("drop schema " + schema + " cascade");
  await db.end();
}

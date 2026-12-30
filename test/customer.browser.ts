import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import files from "@fastify/static";
import { chromium } from "@playwright/test";
import { simpleParser } from "mailparser";
import { Pool } from "pg";
import { SMTPServer } from "smtp-server";
import { buildApp } from "../server/app.js";
import { attachRuntime } from "../server/runtime.js";

test("customer email link, attachments, public conversation and sign-out stay separate from staff", async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert(
    connectionString && new URL(connectionString).pathname.endsWith("_test"),
  );
  const schema = "customer_" + crypto.randomUUID().replaceAll("-", "");
  const db = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  await db.query("create schema " + schema);
  const account = {
    email: "admin@example.test",
    password: crypto.randomUUID(),
  };
  const received: string[] = [];
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["AUTH", "STARTTLS"],
    onData(stream, _session, done) {
      simpleParser(stream).then((mail) => {
        received.push(mail.text || "");
        done();
      }, done);
    },
  });
  await new Promise<void>((ok) => smtp.listen(0, "127.0.0.1", ok));
  const address = smtp.server.address();
  assert(address && typeof address === "object");
  Object.assign(process.env, {
    PUBLIC_SUPPORT_DESKS: "2",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(address.port),
    SMTP_USER: "",
    SMTP_FROM: "relay@example.test",
  });
  const app = await buildApp(db, account);
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    smtp.close();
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
  });

  const errors: string[] = [];
  app.addHook("onRequest", async (req) => {
    if (
      req.url.startsWith("/support/") &&
      (req.headers.cookie || req.headers["x-workspace-user"])
    )
      errors.push("Customer endpoint received employee credentials");
  });
  await attachRuntime(app, db);
  await app.register(files, {
    root: resolve(process.env.DESK_BROWSER_ROOT || "dist/web"),
    list: false,
    redirect: false,
  });
  const host = await app.listen({ port: 0, host: "127.0.0.1" });
  process.env.PUBLIC_URL = host;
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400)
      errors.push(response.status() + " " + new URL(response.url()).pathname);
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const visible = (text: string) =>
    page.getByText(text, { exact: true }).waitFor();
  async function check(name: string) {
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
  const manager = page.request;
  assert((await manager.post(host + "/api/login", { data: account })).ok());
  const provision = await manager.post(host + "/api/desks", {
    data: {
      name: "Customer care",
      prefix: "CS",
      mail: "care@example.test",
      locale: "en",
      template: "support",
      inventory: false,
      knowledge: true,
      categories: [],
    },
  });
  assert.equal(provision.status(), 201);
  await page.goto(host + "/?desk=2#portal");
  const listing = page
    .getByRole("article")
    .filter({ hasText: "Order or return" });
  await listing.getByRole("button", { name: "Edit" }).click();
  const share = page.getByRole("checkbox", {
    name: "Show to external customers",
  });
  assert(!(await share.isChecked()));
  await share.check();
  await button("Save service").click();
  await listing.getByText("External customers").waitFor();
  const guide = await manager.post(host + "/d/2/api/articles", {
    data: {
      title: "Returns",
      body: "Use a prepaid label.",
      internal: false,
      external: true,
    },
  });
  assert.equal(guide.status(), 200);
  const portal = host + "/?support=2";
  await page.goto(portal);
  await page.getByLabel("Email address").fill("buyer@example.test");
  const colors = await page.locator(".customer-banner").evaluate((banner) => {
    const style = getComputedStyle(banner);
    return [style.backgroundColor, style.color];
  });
  const luminance = (color: string) => {
    const [r, g, b] = color.match(/\d+/g)!.map((channel) => {
      const x = Number(channel) / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = colors.map(luminance);
  const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert(
    contrast >= 4.5,
    "customer banner must remain legible with the shared theme",
  );
  await check("customer-access");
  await button("Send sign-in link").click();
  await visible("Check your inbox");
  assert.equal(received.length, 1);
  const link = received[0].match(
    /https?:\/\/[^\s]+\/\?support=2#access=[\w-]+/,
  )?.[0];
  assert(
    link && link.startsWith(portal + "#access="),
    "expected an email link to this workspace",
  );
  await page.goto(link);
  await visible("No tickets yet");
  assert.equal(page.url(), portal);
  await page.getByRole("link", { name: "New ticket" }).click();
  const subject = "Replacement package";
  const description = "Please confirm the delivery date.";
  await page.getByLabel("Subject").fill("Returns");
  await button("Check support guides").click();
  await visible("Use a prepaid label.");
  await page.getByLabel("Subject").fill(subject);
  await page.locator("textarea").fill(description);
  await button("Check support guides").click();
  await visible("Insufficient evidence");
  assert.equal(await page.locator("textarea").inputValue(), description);
  const file = (name: string, value: string) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(value),
  });
  const receipt = file("receipt.txt", "order 784");
  const invoice = file("invoice.txt", "UTF-8 貨件\ninvoice 116");
  await page.locator("input[type=file]").setInputFiles([receipt, invoice]);
  await check("customer-compose");
  await button("Create ticket").click();
  await visible(description);
  await visible("#CS-1");
  async function verifyFile(expected: typeof receipt) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button(expected.name).click(),
    ]);
    assert.equal(download.suggestedFilename(), expected.name);
    assert.deepEqual(await readFile(await download.path()), expected.buffer);
    await download.delete();
  }
  await verifyFile(receipt);
  await verifyFile(invoice);
  await check("customer-conversation");
  const ticket = host + "/d/2/api/tickets/1";
  const staff = await (await manager.get(ticket)).json();
  assert.equal(staff.subject, subject);
  assert.equal(staff.messages[0].files.length, 2);
  const published = "Your replacement ships tomorrow.";
  const note = "Internal verification note";
  for (const body of [note, published]) {
    const response = await manager.post(ticket + "/messages", {
      data: { body, internal: body === note },
    });
    assert(response.ok(), await response.text());
  }
  await button("Refresh").click();
  await visible(published);
  await check("customers-en");
  await button("繁體中文").click();
  await button("傳送回覆").waitFor();
  await check("customers-zh-TW");
  await button("English").click();
  await button("Send reply").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Refresh").click();
  await visible(published);
  assert.equal(await page.getByText(note).count(), 0);
  await check("customer-conversation-mobile");
  const reply = "Thank you, here is my confirmation.";
  await page.locator("textarea").fill(reply);
  const confirmation = file("confirmation.txt", "OK");
  await page.locator("input[type=file]").setInputFiles(confirmation);
  await button("Send reply").click();
  await visible(reply);
  await page.getByRole("link", { name: "All tickets" }).click();
  await visible(subject);
  await check("customer-list-mobile");
  await page.reload();
  await page.getByText(subject, { exact: true }).click();
  await visible(reply);
  await verifyFile(confirmation);
  await page.getByRole("link", { name: "All tickets" }).click();
  await page.getByRole("link", { name: "New ticket" }).click();
  const service = page.locator("select[name=service]");
  await service.selectOption({ label: "Order or return" });
  assert.equal(await service.locator("option").count(), 2);
  await page.locator("[name=answer0]").fill("ORD-6655");
  await page.locator("[name=answer1]").selectOption("Return");
  await page.locator("[name=answer2]").fill("Damaged on delivery");
  await page.locator("input[type=file]").setInputFiles(receipt);
  await check("customer-form-mobile");
  await button("Create ticket").click();
  await visible("#CS-2");
  await verifyFile(receipt);
  const formTicket = await (
    await manager.get(host + "/d/2/api/tickets/2")
  ).json();
  assert.equal(formTicket.category, "Order or return");
  assert.match(formTicket.body, /ORD-6655/);
  assert.match(formTicket.body, /Request — Return/);
  await button("繁體中文").click();
  await button("傳送回覆").waitFor();
  await check("customer-conversation-zh");
  await button("登出").click();
  await button("寄送登入連結").waitFor();
  await page.reload();
  await button("寄送登入連結").waitFor();
  assert.equal(await page.getByText(subject).count(), 0);
  assert(
    (await manager.get(host + "/api/me")).ok(),
    "customer sign-out ended the employee session",
  );
  assert.deepEqual(errors, []);
});

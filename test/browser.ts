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
const schema = "ui_" + randomUUID().replaceAll("-", "");
const db = new Pool({
  connectionString: url.href,
  options: "-c search_path=" + schema,
});
const port = Number(process.env.TEST_PORT || 3467);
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
    HELPDESK_NAME: "",
    HELPDESK_ORG: "",
    HELPDESK_LOGO_FILE: "",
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
  await db.query(
    "insert into " +
      schema +
      ".articles(title,body) values ('Display connection','Check cable and power.')",
  );
  await db.query(
    "insert into " +
      schema +
      ".tickets(subject,requester_id,assignee_id) select 'Queue item '||i,1,1 from generate_series(1,56)i",
  );
  for (const width of [1440, 768, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 },
    });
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
      const brand = page.locator(".brand");
      assert.equal(await brand.innerText(), "Helpdesk Helper");
      assert.equal(await page.title(), "Helpdesk Helper");
      await page.locator("input[type=email]").fill(email);
      await page.locator("input[type=password]").fill(password);
      await submit();
      await page
        .getByRole("heading", { name: /Tickets|工單/ })
        .first()
        .waitFor();
      assert.equal(await brand.innerText(), "Helpdesk Helper");
      assert.equal(await page.title(), "Helpdesk Helper");
      assert(
        await brand
          .locator("span")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
        "Truncated brand at " + width,
      );
      if (width === 390) {
        for (const narrow of [320, 360]) {
          await page.setViewportSize({ width: narrow, height: 844 });
          const label = brand.locator("span");
          assert(
            await label.evaluate((el) => el.scrollWidth <= el.clientWidth),
            "Truncated brand at " + narrow,
          );
          const fallback = await page.addStyleTag({
            content:
              '.desk-header .brand span { font-family: "DejaVu Sans", sans-serif }',
          });
          assert(
            await label.evaluate(
              (el) =>
                el.scrollWidth <= el.clientWidth &&
                document.documentElement.scrollWidth <= innerWidth,
            ),
            "Truncated fallback brand at " + narrow,
          );
          await fallback.evaluate((el) => el.parentNode?.removeChild(el));
        }
        await page.setViewportSize({ width, height: 844 });
      }
      assert.deepEqual(
        (await page.locator(".home-tabs a").allTextContents())
          .slice(0, 5)
          .map((s) => s.split(" (")[0]),
        ["My tickets", "My overdue", "Group tickets", "Unassigned", "Unread"],
      );
      const pages = page.getByRole("group", { name: "Pagination" });
      await pages.getByLabel("Go to page").fill("3");
      await pages.getByLabel("Go to page").press("Enter");
      await page
        .locator("tbody")
        .getByText("Queue item 1", { exact: true })
        .waitFor();
      await pages.getByLabel("Previous page").click();
      await page
        .locator("tbody")
        .getByText("Queue item 25", { exact: true })
        .waitFor();
      await pages.getByLabel("Rows per page").selectOption("50");
      await page
        .locator("tbody")
        .getByText("Queue item 56", { exact: true })
        .waitFor();
      assert.equal(await pages.getByLabel("Go to page").inputValue(), "1");
      assert.ok(
        await pages
          .locator(".page-of")
          .evaluate((e) => e.getBoundingClientRect().width > 0),
      );
      if (width === 390)
        assert.ok(
          await page
            .locator(".select-ticket")
            .first()
            .evaluate((e) => e.getBoundingClientRect().height >= 44),
        );
      const rail = page.locator("nav.desk-rail");
      assert.equal(
        await page.locator("nav details").count(),
        0,
        "Every workspace must be reachable without expanding a folder",
      );
      if (width < 960)
        await page.getByRole("button", { name: "Menu", exact: true }).click();
      assert(
        await rail
          .locator(".space-switch strong")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
        "Truncated workspace at " + width,
      );
      // Wider fallback fonts must still show the full default name.
      const wide = await page.addStyleTag({
        content:
          ".space-switch strong { font-size: 17px; letter-spacing: 1px }",
      });
      assert(
        await rail
          .locator(".space-switch strong")
          .evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              el.scrollHeight <= el.clientHeight,
          ),
        "Clipped workspace with wide text at " + width,
      );
      await wide.evaluate((el) => el.parentNode?.removeChild(el));
      for (const path of [
        "inbox",
        "portal",
        "articles",
        "assets",
        "assets?kind=License",
        "people",
        "dashboard",
        "policy",
        "settings",
      ]) {
        const item = rail.locator('a[href="#' + path + '"]');
        assert.equal(await item.count(), 1);
        assert.ok(await item.isVisible());
      }
      await rail.locator('a[href="#dashboard"]').click();
      await page.waitForURL(/#dashboard$/);
      await page.locator(".stats").waitFor();
      assert.equal(await page.locator(".home-tabs").count(), 0);
      await shot(page, "dashboard-" + width);
      await navigate("assets/new");
      await input("tag").fill("IT-" + width);
      await input("name").fill("Engineering laptop");
      await input("model").fill("T14");
      await input("serial").fill("LAP" + width);
      await submit();
      await page.waitForURL(/#assets\/\d+$/);
      const assetId = page.url().split("/").at(-1)!;
      await page
        .getByRole("button", { name: "Check out", exact: true })
        .first()
        .click();
      await input("user_id").selectOption({ index: 1 });
      await submit();
      await page.locator("dialog").waitFor({ state: "hidden" });
      await page
        .getByRole("button", { name: "Check in", exact: true })
        .first()
        .waitFor();
      await shot(page, "issued-" + width);
      await db.query(
        "update assets set details=details || jsonb_build_object('intune.presence','Managed') where id=$1",
        [assetId],
      );
      await db.query(
        `with license as (insert into assets(tag,name,kind) values ($1,'Editor','License') returning id), issue as (insert into allocations(asset_id,user_id,quantity) select id,1,1 from license returning id,asset_id)
         insert into license_positions(asset_id,seat,allocation_id) select asset_id,1,id from issue`,
        ["SW-" + width],
      );
      await navigate("tickets/new?asset=" + assetId);
      await input("subject").fill("Display fails to wake " + width);
      await input("body").fill("After undocking and reconnecting.");
      await page.getByRole("button", { name: "Ask knowledge base" }).click();
      await page.getByText("Check cable and power.", { exact: true }).waitFor();
      await input("asset_id").selectOption(assetId);
      if (width !== 768) await input("asset_id").selectOption("");
      await input("priority").selectOption("High");
      await submit();
      await page.waitForURL(/#tickets\/\d+$/);
      const link = page.url();
      await page.getByRole("button", { name: "Suggest reply" }).click();
      await page.getByRole("button", { name: "Insert into draft" }).click();
      assert.equal(await input("body").inputValue(), "Check cable and power.");
      await input("body").fill("Keep my draft");
      const context = page.locator(".case-context");
      const devices = context.getByRole("button", { name: /Devices/ });
      await devices.click();
      await context
        .getByText(/Intune · Managed/)
        .first()
        .waitFor();
      if (width !== 768)
        await context
          .getByRole("button", { name: "Link device IT-" + width, exact: true })
          .click();
      await context.getByText("Linked", { exact: true }).waitFor();
      await shot(page, "devices-" + width);
      await context.getByRole("button", { name: /Licenses/ }).click();
      await context.getByText("Seat 1", { exact: true }).first().waitFor();
      await context
        .getByText("SW-" + width + " · Editor", { exact: true })
        .waitFor();
      await shot(page, "seats-" + width);
      await context.getByRole("button", { name: /Requester history/ }).click();
      await context.locator("a[href^='#tickets/']").first().waitFor();
      assert.equal(await input("body").inputValue(), "Keep my draft");
      await context.getByRole("button", { name: /Requester history/ }).click();
      await page
        .getByRole("button", { name: "Internal note", exact: true })
        .click();
      await input("body").fill("Staff only");
      await page.keyboard.press("Control+k");
      const quick = page.getByRole("dialog", { name: "Quick search" });
      await quick.getByRole("searchbox").fill("IT-" + width);
      await quick.locator('a[href="#assets/' + assetId + '"]').click();
      await page.locator("h1").waitFor();
      await page
        .locator('.case-tabs a[href="#tickets/' + link.split("/").at(-1) + '"]')
        .click();
      await page.waitForURL(link);
      assert.equal(await input("body").inputValue(), "Keep my draft");
      await page
        .getByRole("button", { name: "Internal note", exact: true })
        .click();
      assert.equal(await input("body").inputValue(), "Staff only");
      await page.getByRole("button", { name: "Reply", exact: true }).click();
      await input("body").fill("Please check the dock.\n> Previous issue");
      await input("file").setInputFiles([
        {
          name: "status.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Checked"),
        },
        {
          name: "log.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Diagnostics"),
        },
      ]);
      const posted = page.waitForResponse(
        (result) =>
          result.url().endsWith("/messages") &&
          result.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Send reply" }).click();
      assert.equal((await posted).status(), 200);
      await page
        .locator("article")
        .getByText("Please check the dock.", { exact: true })
        .first()
        .waitFor();
      await page.reload();
      await page
        .locator("article")
        .getByText("Please check the dock.", { exact: true })
        .first()
        .waitFor();
      assert.equal(await input("body").inputValue(), "");
      const log = page.getByRole("link", { name: "log.txt", exact: true });
      await log.waitFor();
      const logDownload = await page.request.get(
        new URL((await log.getAttribute("href"))!, host).href,
      );
      assert.equal((await logDownload.body()).toString(), "Diagnostics");
      await page.getByText("Show quoted text", { exact: true }).click();
      await page.getByText("> Previous issue", { exact: true }).waitFor();
      await page.getByText("Email delivery history", { exact: true }).click();
      await page
        .getByText("No email notifications for this ticket.", { exact: true })
        .waitFor();
      await shot(page, "ticket-" + width);
      await navigate("assets/" + assetId);
      await page
        .locator("main")
        .getByText("Display fails to wake " + width, { exact: false })
        .first()
        .waitFor();
      await page
        .getByRole("button", { name: "Check in", exact: true })
        .first()
        .click();
      await submit();
      await page.locator("dialog").waitFor({ state: "hidden" });
      await page
        .getByRole("button", { name: "Check out", exact: true })
        .first()
        .waitFor();
      await navigate("tickets");
      await page.getByRole("button", { name: "Filters", exact: true }).click();
      await page.getByLabel("Filter priority").selectOption("High");
      await page
        .locator("input[type=search]")
        .fill("Display fails to wake " + width);
      await page
        .getByRole("link", {
          name: new RegExp("Display fails to wake " + width),
        })
        .first()
        .click();
      await input("body").waitFor();
      await navigate("tickets");
      assert.equal(
        await page.getByLabel("Filter priority").inputValue(),
        "High",
      );
      assert.equal(
        await page.locator("input[type=search]").inputValue(),
        "Display fails to wake " + width,
      );
      const ticketId = link.split("/").at(-1)!;
      const command = (name: string) =>
        page.locator(".commands").getByRole("button", { name, exact: true });
      const tick = page.getByLabel("Select ticket " + ticketId, {
        exact: true,
      });
      await tick.waitFor();
      await command("Edit in grid view").click();
      await page
        .getByLabel("Category " + ticketId, { exact: true })
        .fill("Docking");
      await command("Save changes").click();
      await page
        .locator("td")
        .filter({ hasText: /^Docking$/ })
        .first()
        .waitFor();
      await tick.check();
      await command("Assign to me").click();
      await page.getByText("Assigned · 1", { exact: true }).waitFor();
      await page.locator('.home-tabs [href$="unread"]').click();
      await tick.check();
      await command("Mark as Read").click();
      await tick.waitFor({ state: "detached" });
      await page.locator('.home-tabs [href$="mine"]').click();
      await tick.check();
      await command("Mark as Unread").click();
      await page.getByText("Marked as unread · 1", { exact: true }).waitFor();
      await page.locator(".unread").filter({ has: tick }).waitFor();
      const download = page.waitForEvent("download");
      await command("Export").click();
      assert.equal((await download).suggestedFilename(), "tickets.csv");
      await shot(page, "list-" + width);
      const receipt = page.waitForResponse(
        (r) =>
          r.url().endsWith("/tickets/read") && r.request().method() === "POST",
      );
      await page
        .locator("tbody tr")
        .filter({ has: tick })
        .getByText("Display fails to wake " + width, { exact: true })
        .click();
      assert.equal((await receipt).status(), 200);
      await command("History").click();
      await page.locator("#ticket-history details[open]").waitFor();
      const back = page.locator(".case-tools a");
      await back.click();
      await page.waitForURL(/filter=mine$/);
      await tick.waitFor();
      assert.equal(
        await page.locator(".unread").filter({ has: tick }).count(),
        0,
      );
      await page
        .locator("tbody tr")
        .filter({ has: tick })
        .getByText("Display fails to wake " + width, { exact: true })
        .click();
      const properties = page.locator(".properties");
      await properties
        .locator('select[name=assignee_id] option[value="1"]')
        .waitFor({ state: "attached" });
      await properties.locator("select[name=status]").selectOption("Pending");
      const saved = page.waitForResponse(
        (r) =>
          r.url().endsWith("/tickets/" + ticketId) &&
          r.request().method() === "PATCH",
      );
      await properties
        .getByRole("button", { name: "Save", exact: true })
        .click();
      assert.equal((await saved).status(), 200);
      await page.reload();
      assert.equal(
        await properties.locator("select[name=status]").inputValue(),
        "Pending",
      );
      await navigate("assets");
      await page.locator("table").first().waitFor();
      await shot(page, "inventory-" + width);
      await navigate("inbox");
      await page.locator(".triage-item input").first().check();
      await page.locator(".triage button[type=submit]").click();
      await page
        .locator(".triage [role=status]")
        .filter({ hasText: /Tickets updated/ })
        .waitFor();
      await page.locator(".triage-item a").first().click();
      await input("body").waitFor();
      await page.getByText("Requester history").waitFor();
      await page
        .locator(".case-context")
        .getByRole("button", { name: /Licenses/ })
        .click();
      await page
        .locator(".case-context")
        .getByText("Seat 1", { exact: true })
        .first()
        .waitFor();
      assert.equal(await page.locator(".case-context").count(), 1);
      await shot(page, "inbox-" + width);
      await navigate("settings");
      const destination = page.getByRole("combobox", { name: "Destination" });
      const entry = page.getByLabel("Entry URL");
      for (const key of [
        "new",
        "services",
        "tickets",
        "equipment",
        "knowledge",
      ]) {
        await destination.selectOption(key);
        assert.equal(await entry.inputValue(), host + "/?launch=" + key);
      }
      const popup = page.waitForEvent("popup");
      await page.getByRole("link", { name: /Open in new tab/ }).click();
      const knowledge = await popup;
      await knowledge.waitForURL(host + "/#articles");
      await knowledge.locator("nav.desk-rail").waitFor({ state: "attached" });
      await knowledge.close();
      await shot(page, "launch-" + width);
      if (width === 1440) {
        await db.query(
          "insert into " +
            schema +
            ".support_identity_reviews(scope,item_id,field,lookup_id) values ('site/list','43','CustomerLookupId','20')",
        );
        await db.query(
          "insert into " +
            schema +
            ".mailbox_jobs(scope,remote_id,received_at,state,attempts,reason) select 'local',n,now(),'failed',8,'Failure for job '||n from generate_series(1,11) n",
        );
        await page.reload();
        const reviews = page.locator(".review-list");
        await reviews.locator("summary").first().click();
        await reviews.locator("details summary").first().click();
        await reviews.getByLabel("Verified account email").fill(email);
        await reviews
          .getByLabel("Reason for decision")
          .fill("Validated at source");
        await reviews
          .getByRole("button", { name: "Confirm requester" })
          .click();
        await reviews.getByRole("button", { name: "Revoke mapping" }).waitFor();
        await reviews.getByLabel("Reason for decision").fill("Source changed");
        await reviews.getByRole("button", { name: "Revoke mapping" }).click();
        await reviews
          .getByRole("button", { name: "Confirm requester" })
          .waitFor();
        const exceptions = page.locator(".mail-issues");
        await exceptions.getByLabel("Next page").click();
        await exceptions.getByText(/Failure for job 1 /).waitFor();
        await exceptions.getByRole("button", { name: "Retry intake" }).click();
        await exceptions.getByText("Mailbox exceptions (10)").waitFor();
        await exceptions.getByText(/Failure for job 11 /).waitFor();
      }
      await page.locator('a[href="#settings/assistant"]').click();
      await page.getByLabel("Monthly calls per person").fill(String(width));
      await page.getByRole("button", { name: "Save limits" }).click();
      await page.getByText("Limits saved").waitFor();
      await page.reload();
      assert.equal(
        await page.getByLabel("Monthly calls per person").inputValue(),
        String(width),
      );
      await shot(page, "limits-" + width);
      await page.locator('a[href="#settings/permissions"]').click();
      await page.getByRole("heading", { name: /Agent permissions/ }).waitFor();
      await page.locator('a[href="#settings/sla"]').click();
      await page.locator('a[href="#policy/calendar"]').click();
      await page.waitForURL(/#policy\/calendar$/);
      await page.getByRole("button", { name: "Save calendar" }).click();
      await page.getByText("Calendar saved").waitFor();
      await shot(page, "automation-" + width);
      console.log(
        "PASS",
        width,
        "login, asset issue, ticket link, reply, upload, reload, return, triage, calendar",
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

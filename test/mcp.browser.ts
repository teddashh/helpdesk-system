import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import files from "@fastify/static";
import { Pool } from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildApp } from "../server/app.js";
import { attachRuntime } from "../server/runtime.js";

const url = process.env.TEST_DATABASE_URL;
assert(url && new URL(url).pathname.endsWith("_test"));
const schema = "mcp_ui_" + crypto.randomUUID().replaceAll("-", "");
const db = new Pool({
  connectionString: url,
  options: "-c search_path=" + schema,
});
const login = { email: "staff@example.test", password: crypto.randomUUID() };
const browser = await chromium.launch();
await db.query("create schema " + schema);
const app = await buildApp(db, login);
try {
  await attachRuntime(app, db);
  await app.register(files, {
    root: resolve("dist/web"),
    list: false,
    redirect: false,
  });
  const host = await app.listen({ host: "127.0.0.1", port: 0 });
  for (const width of [1440, 390]) {
    const zh = width === 390;
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const tools = async () => {
      if (zh) await button("選單").click();
      await page
        .getByRole("link", {
          name: zh ? "Agent 工具" : "Agent tools",
          exact: true,
        })
        .click();
    };
    if (zh)
      await page.addInitScript(() =>
        localStorage.setItem("relay.locale", "zh-TW"),
      );
    await page.goto(host);
    await page.locator("input[type=email]").fill(login.email);
    await page.locator("input[type=password]").fill(login.password);
    await page.locator("form button[type=submit]").last().click();
    await page.locator(".space-switch").waitFor({ state: "attached" });
    const requester = (await (await page.request.get(host + "/api/me")).json())
      .id;
    await tools();
    await page.locator('select[name="scope"]').selectOption("proposals");
    await button(zh ? "建立 7 天金鑰" : "Create 7-day key").click();
    const token = await page.locator("input[readonly]").inputValue();
    await button(zh ? "隱藏金鑰" : "Hide key").click();
    const client = new Client({ name: "mcp-browser", version: "1" });
    const subject = "Renew screen reader " + width;
    const body = "Please restore access before Friday.";
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ["--import", "tsx", "server/mcp-stdio.ts"],
          env: {
            HELPDESK_URL: host,
            HELPDESK_DESK_ID: "1",
            HELPDESK_MCP_TOKEN: token,
          },
        }),
      );
      const result = await client.callTool({
        name: "propose_create_ticket",
        arguments: { requester_id: requester, subject, body },
      });
      assert(!result.isError);
    } finally {
      await client.close();
    }
    await page.getByText(subject, { exact: true }).waitFor();
    await page.getByText(body, { exact: true }).waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + width,
    );
    await button(zh ? "核准並套用" : "Approve and apply").click();
    await page.locator('[role="status"] a[href^="#tickets/"]').click();
    await page.locator("h1").filter({ hasText: subject }).waitFor();
    await page.locator(".timeline").getByText(body, { exact: true }).waitFor();
    await tools();
    await button(
      zh ? "撤銷金鑰並取消提案" : "Revoke key and cancel proposals",
    ).click();
    await page.locator('select[name="scope"]').waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log("MCP browser approval passed at " + width + "px");
  }
} finally {
  await browser.close();
  await db.query("drop schema " + schema + " cascade");
  await app.close();
}

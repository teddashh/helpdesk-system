import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { desk } from "./desk.js";

test("stdio tools call Fastify over HTTP and require one-use authenticated approval", async (t) => {
  const { app, call, account, db } = await desk(t);
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const agent = await account("agent"),
    other = await account("agent"),
    customer = await account();
  const review = (
    id: string,
    status = 200,
    sid = agent.sid,
    decision = "approve",
  ) => call("POST", "mcp/review", { id, decision }, status, sid);
  await call("POST", "mcp/key", {}, 403, customer.sid);
  const { token } = await call(
    "POST",
    "mcp/key",
    { tickets: true, proposals: true },
    200,
    agent.sid,
  );
  const client = new Client({ name: "protocol-test", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "server/mcp-stdio.ts"],
    env: {
      HELPDESK_URL: base,
      HELPDESK_DESK_ID: "1",
      HELPDESK_MCP_TOKEN: token,
    },
  });
  await client.connect(transport);
  t.after(() => client.close());
  const list = (await client.listTools()).tools;
  assert.equal(list.length, 8);
  assert.ok(!list.some((x) => x.name.includes("approve")));
  const invoke = async (
    name: string,
    input: Record<string, unknown>,
    error = false,
  ) => {
    const result = await client.callTool({ name, arguments: input });
    const output = (result.content as { text: string }[])[0].text;
    assert.equal(Boolean(result.isError), error, output);
    return JSON.parse(output);
  };
  for (const [stage, internal] of [
    ["published", true],
    ["published", false],
    ["draft", false],
    ["archived", false],
  ] as const) {
    await call("POST", "articles", {
      title: "Desk recovery " + stage + internal,
      body: "Steps",
      stage,
      internal,
    });
  }
  const { articles } = await invoke("search_knowledge_base", {
    query: "recovery",
  });
  assert.deepEqual(
    articles.map((a: { title: string }) => a.title),
    ["Desk recovery publishedfalse"],
  );
  const local = await invoke("ask_knowledge_base", { question: "recovery" });
  assert.equal(local.answer, "Steps");
  assert.equal(local.sources.length, 1);
  assert.equal(local.sources[0].version, 1);
  const declined = await invoke("ask_knowledge_base", {
    question: "recovery error E77777",
  });
  assert.equal(declined.handoff, true);
  assert.equal(declined.answer, "");
  assert.equal((await db.query("select * from assistant_turns")).rowCount, 0);
  const create = await invoke("propose_create_ticket", {
    subject: "Printer offline",
    body: "Paper jam",
    requester_id: customer.id,
  });
  assert.equal(create.state, "pending_human_approval");
  assert.deepEqual(await call("GET", "tickets"), []);
  assert.equal(
    (await call("GET", "mcp", undefined, 200, agent.sid)).pending[0].payload
      .input.body,
    "Paper jam",
  );
  await call(
    "POST",
    "mcp/key",
    { tickets: true, proposals: true },
    200,
    other.sid,
  );
  await review(create.id, 409, other.sid);
  await call(
    "POST",
    "mcp/review",
    { decision: "approve", id: create.id, body: "altered" },
    400,
    agent.sid,
  );
  const unauthorized = await fetch(base + "/api/mcp/review", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: JSON.stringify({ decision: "approve", id: create.id }),
  });
  assert.equal(unauthorized.status, 401);
  const { id } = await review(create.id);
  await review(create.id, 409);
  assert.equal(
    (await invoke("search_tickets", { query: "print" })).tickets[0].id,
    id,
  );
  const read = () => invoke("get_ticket", { ticket_id: id });
  const target = async () => ({
    ticket_id: id,
    revision: (await read()).revision,
  });
  const stale = await invoke("propose_reply", {
    ...(await target()),
    body: "Please reset",
  });
  await call("POST", "tickets/" + id + "/messages", {
    internal: true,
    body: "private",
  });
  await review(stale.id, 409);
  assert.deepEqual((await read()).messages, []);
  await review(stale.id, 200, agent.sid, "reject");
  const reply = await invoke("propose_reply", {
    ...(await target()),
    body: "Check tray",
  });
  await review(reply.id);
  assert.equal((await read()).messages[0].body, "Check tray");
  const update = await invoke("propose_update_ticket", {
    ...(await target()),
    status: "Pending",
  });
  await review(update.id);
  assert.equal((await read()).status, "Pending");
  const assign = await invoke("propose_assign_ticket", {
    ...(await target()),
    assignee_id: other.id,
  });
  await review(assign.id);
  assert.equal((await read()).assignee_id, other.id);
  const audit = await db.query(
    "select * from history where action='MCP approved' and actor=$1",
    [agent.id],
  );
  assert.equal(audit.rowCount, 4);
  const expires = await invoke("propose_assign_ticket", {
    ...(await target()),
    assignee_id: agent.id,
  });
  await db.query("update mcp_proposals set expires=now()");
  await review(expires.id, 409);
  await call("DELETE", "mcp/key", undefined, 200, agent.sid);
  await invoke("search_tickets", { query: "print" }, true);
});

test("MCP scope, role, revocation and workspace enforcement", async (t) => {
  const { app, account, call } = await desk(t);
  const agent = await account("agent");
  const tool = async (
    token: string,
    id: number,
    status: number,
    name = "search_tickets",
    input: object = { query: "task" },
  ) => {
    const result = await app.inject({
      method: "POST",
      url: "/mcp/" + id + "/tools",
      headers: { authorization: "Bearer " + token },
      payload: { tool: name, input },
    });
    assert.equal(result.statusCode, status, result.body);
  };
  const kb = await call("POST", "mcp/key", {}, 200, agent.sid);
  await tool(kb.token, 1, 403);
  const readonly = await call(
    "POST",
    "mcp/key",
    { tickets: true },
    200,
    agent.sid,
  );
  await tool(kb.token, 1, 401);
  await tool(readonly.token, 1, 200);
  await tool(readonly.token, 1, 403, "propose_create_ticket", {
    requester_id: agent.id,
    subject: "one",
    body: "two",
  });
  const hr = await call(
    "POST",
    "desks",
    {
      name: "Personnel",
      prefix: "HR",
      template: "hr",
      inventory: false,
      knowledge: false,
      mail: null,
      categories: [],
    },
    201,
  );
  const next = await call("PUT", "desks/2/members", {
    version: hr.version,
    email: agent.email,
    role: "agent",
  });
  const key = await app.inject({
    method: "POST",
    url: "/d/2/api/mcp/key",
    cookies: { sid: agent.sid },
    payload: { tickets: true, proposals: true },
  });
  assert.equal(key.statusCode, 200);
  const { token } = key.json();
  await tool(token, 1, 401);
  await tool(readonly.token, 2, 401);
  await tool(token, 2, 200);
  await tool(token, 2, 403, "search_knowledge_base");
  await tool(token, 2, 403, "ask_knowledge_base", { question: "recovery" });
  await call("PUT", "desks/2/members", {
    version: next.version,
    email: agent.email,
    role: null,
  });
  await tool(token, 2, 401);
});

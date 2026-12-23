import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { buildApp } from "../server/app.js";
test("roles, ownership, stale edits, notes, attachments, SLA and session revocation", async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url && new URL(url).pathname.endsWith("_test"));
  const db = new Pool({ connectionString: url });
  const password = "test passphrase only";
  const app = await buildApp(db, { email: "admin@example.test", password });
  t.after(() => app.close());
  const send = async (
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    cookie = "",
    data?: unknown,
    status = 200,
  ) => {
    const res = await app.inject({
      url: "/api/" + path,
      method,
      headers: {
        cookie,
        ...(data ? { "content-type": "application/json" } : {}),
      },
      payload: data ? JSON.stringify(data) : undefined,
    });
    assert.equal(res.statusCode, status, path + " " + res.body.slice(0, 140));
    return res;
  };
  async function login(email: string) {
    return (
      "sid=" +
      (await send("POST", "login", "", { email, password })).cookies[0].value
    );
  }
  await send("GET", "tickets", "", undefined, 401);
  const admin = await login("admin@example.test");
  const create = async (role: string) => {
    const email = crypto.randomUUID() + "@example.test";
    const { id } = (
      await send("POST", "users", admin, {
        name: "Staff",
        role,
        email,
        password,
      })
    ).json();
    return { id, sid: await login(email) };
  };
  const agent = await create("agent"),
    a = await create("requester"),
    b = await create("requester");
  await send("GET", "users", a.sid, undefined, 403);
  await send(
    "POST",
    "tickets",
    a.sid,
    { requester_id: b.id, subject: "test", body: "x" },
    403,
  );
  await send("PUT", "admin/sla", admin, {
    Low: 80,
    Normal: 24,
    High: 8,
    Urgent: 2,
  });
  const { id } = (
    await send("POST", "tickets", a.sid, {
      subject: "Laptop",
      body: "Failed",
      priority: "Urgent",
    })
  ).json();
  const path = "tickets/" + id;
  const item = (await send("GET", path, agent.sid)).json();
  assert.equal(Date.parse(item.due_at) - Date.parse(item.created_at), 7200000);
  await send("GET", path, b.sid, undefined, 404);
  await send("PATCH", path, a.sid, { version: 1, assignee_id: agent.id }, 403);
  await send("PATCH", path, agent.sid, {
    version: 1,
    assignee_id: agent.id,
    status: "Pending",
  });
  await send("PATCH", path, agent.sid, { version: 1, status: "Closed" }, 409);
  await send("POST", path + "/messages", agent.sid, {
    body: "secret",
    internal: true,
    file: { name: "log.txt", base64: "dGVzdA==" },
  });
  assert.equal((await send("GET", path, agent.sid)).json().priority, "Urgent");
  await db.query(
    "insert into ticket_origins(ticket_id,source,url) values($1,'External',$2)",
    [id, "https://example.org/case/1"],
  );
  assert.equal(
    (await send("GET", path, agent.sid)).json().origin.url,
    "https://example.org/case/1",
  );
  assert.equal((await send("GET", path, a.sid)).json().origin.url, null);
  const note = (await send("GET", path, agent.sid)).json().messages[0];
  assert.equal((await send("GET", "files/" + note.id, agent.sid)).body, "test");
  await send("GET", "files/" + note.id, a.sid, undefined, 404);
  assert.equal((await send("GET", path, a.sid)).json().messages.length, 0);
  await send(
    "POST",
    path + "/messages",
    a.sid,
    { body: "secret", internal: true },
    403,
  );
  await send("POST", path + "/messages", b.sid, { body: "test" }, 404);
  await send("PATCH", path, a.sid, { version: 2, status: "Closed" });
  await send("POST", path + "/messages", a.sid, { body: "reopen" });
  assert.equal((await send("GET", path, a.sid)).json().status, "Open");
  const kb = (
    await send("POST", "articles", agent.sid, {
      title: "Reboot",
      body: "Restart computer",
      internal: true,
    })
  ).json();
  assert.equal(
    (await send("GET", "articles", b.sid))
      .json()
      .some((r: { id: number }) => r.id === kb.id),
    false,
  );
  await send("DELETE", "articles/" + kb.id, admin);
  await send("PATCH", "users/" + agent.id, admin, { active: false });
  await send("GET", "tickets", agent.sid, undefined, 401);
  await send("POST", "logout", a.sid, {});
  await send("GET", "tickets", a.sid, undefined, 401);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("triage applies once to every selected revision or rolls back the batch", async (t) => {
  const { call, account } = await desk(t);
  const u = await account();
  const a = await call("POST", "tickets", {
    subject: "Laptop",
    body: "damaged",
    requester_id: u.id,
  });
  const b = await call("POST", "tickets", {
    subject: "Printer",
    body: "jammed",
    requester_id: u.id,
  });
  const items = [
    { id: a.id, version: 1 },
    { id: b.id, version: 1 },
  ];
  await call("POST", "triage", { items, assign: true }, 403, u.sid);
  await call(
    "POST",
    "triage",
    { items: [items[0], items[0]], assign: true },
    400,
  );
  await call(
    "POST",
    "triage",
    { items: [items[0], { id: b.id, version: 3 }], assign: true },
    409,
  );
  assert.equal((await call("GET", "tickets/" + a.id)).assignee_id, null);
  await call("POST", "triage", { items, assign: true, priority: "High" });
  assert.equal((await call("GET", "tickets/" + a.id)).assignee_id, 1);
  assert.equal((await call("GET", "tickets/" + b.id)).priority, "High");
  await call("POST", "triage", { items, assign: true }, 409);
  const ctx = await call("GET", "tickets/" + a.id + "/context");
  assert.equal(ctx.recent[0].id, b.id);
  await call("GET", "tickets/" + a.id + "/context", undefined, 403, u.sid);
});
test("people lookup bounds results and preserves the selected agent across searches", async (t) => {
  const { call, account, db } = await desk(t);
  const user = await account();
  await db.query(
    "insert into users(name,email,role) select 'Person '||n,n||'@test.invalid','requester' from generate_series(1,10000)n",
  );
  await call("GET", "users/options", undefined, 403, user.sid);
  const first = await call("GET", "users/options");
  assert.equal(first.length, 50);
  const last = await call("GET", "users/options?q=9999%40&pin=1");
  assert.deepEqual(
    last.map((x: { id: number }) => x.id),
    [1, 10001],
  );
  assert.equal(
    (await call("GET", "users/options?staff=true&pin=" + user.id)).length,
    1,
  );
  await call("GET", "users/options?staff=oops", undefined, 400);
});
test("a stale workspace cannot mutate another signed-in user's tickets", async (t) => {
  const { account, db, app } = await desk(t);
  const user = await account();
  const result = await app.inject({
    url: "/api/tickets",
    method: "POST",
    headers: { "x-workspace-user": "1:admin" },
    cookies: { sid: user.sid },
    payload: { subject: "old tab", body: "should not be saved" },
  });
  assert.equal(result.statusCode, 401);
  assert.equal((await db.query("select 1 from tickets")).rowCount, 0);
});

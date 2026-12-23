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

import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("bounded queues search literal content and summarize only permitted rows", async (t) => {
  const { db, call, account } = await desk(t);
  const user = await account();
  await db.query(
    "insert into tickets(subject,body,requester_id) select 'Private #'||n,repeat('long body',100),1 from generate_series(1,10000)n",
  );
  const { id } = await call("POST", "tickets", {
    subject: "Office",
    body: "%_",
    requester_id: user.id,
    priority: "High",
    assignee_id: 1,
  });
  const page = await call("GET", "tickets/page");
  assert.equal(page.total, 10001);
  assert.equal(page.items.length, 25);
  assert(!("body" in page.items[0]));
  assert.equal(
    (await call("GET", "tickets/page?filter=mine&priority=High&q=%25_"))
      .items[0].id,
    id,
  );
  assert.equal((await call("GET", "tickets/page?page=2")).items[0].id, 9976);
  assert.equal(
    (await call("GET", "tickets/page", undefined, 200, user.sid)).total,
    1,
  );
  await call("GET", "tickets/page?size=101", undefined, 400);
  const dash = await call("GET", "dashboard", undefined, 200, user.sid);
  assert.equal(dash.active, 1);
  assert.equal(dash.tickets[0].id, id);
  assert.equal((await call("GET", "dashboard")).tickets.length, 8);
});

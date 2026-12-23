import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("home counts, group routing and unread receipts follow assignee activity without exposing another queue", async (t) => {
  const { db, call, account } = await desk(t);
  const agent = await account("agent"),
    employee = await account();
  const group = await call("POST", "policy/teams", {
    name: "IT support",
    members: [1],
  });
  const open = async (subject: string, owner?: number) =>
    (
      await call("POST", "tickets", {
        subject,
        body: "Problem",
        assignee_id: owner,
        requester_id: employee.id,
      })
    ).id;
  const id = await open("Network", 1),
    other = await open("Printer", agent.id),
    pooled = await open("Keyboard");
  await db.query(
    "update tickets set due_at=now()-interval '2 days' where id=$1",
    [id],
  );
  const page = (filter: string, sid?: string) =>
    call("GET", "tickets/page?filter=" + filter, undefined, 200, sid);
  assert.equal((await page("my-overdue")).total, 1);
  const counts = async () => (await call("GET", "work")).counts;
  assert.equal((await counts()).unread, 1);
  const ticket = (await page("unread")).items[0];
  assert.equal(ticket.id, id);
  const receipt = { items: [{ id, activity: ticket.activity }], read: true };
  await call("POST", "tickets/read", receipt, 403, employee.sid);
  await call("POST", "tickets/read", receipt);
  assert.equal((await page("unread")).total, 0);
  assert.equal((await page("unread", agent.sid)).items[0].id, other);
  await call("POST", "tickets/read", { ...receipt, read: false });
  assert.equal((await counts()).unread, 1);
  await call("POST", "tickets/read", receipt);
  await call(
    "POST",
    "tickets/" + id + "/messages",
    { body: "Update" },
    200,
    employee.sid,
  );
  await call("POST", "tickets/read", receipt, 409);
  assert.equal((await counts()).unread, 1);
  await call("POST", "triage", {
    items: [{ id: pooled, version: 1 }],
    assign: false,
    group_id: group.id,
  });
  assert.equal((await counts()).unassigned, 0);
  assert.equal((await page("group")).items[0].group_name, "IT support");
  assert.equal((await page("group", agent.sid)).total, 0);
  await call("GET", "tickets/page?filter=group", undefined, 403, employee.sid);
  await call("POST", "triage", {
    items: [{ id: pooled, version: 2 }],
    assign: true,
  });
  assert.equal((await counts()).group, 0);
  assert.equal((await counts()).mine, 2);
  await call("PATCH", "tickets/" + id, { version: 1, status: "Resolved" });
  assert.equal((await counts()).mine, 1);
});
test("external number stays searchable and grid edits are atomic on stale tickets", async (t) => {
  const { call, db } = await desk(t);
  const a = await call("POST", "tickets", {
      subject: "Point A",
      body: "Issue",
    }),
    b = await call("POST", "tickets", { subject: "Point B", body: "Issue" });
  await db.query(
    "update tickets set external_number='20261223000001' where id=$1",
    [a.id],
  );
  const page = await call("GET", "tickets/page?q=20261223000001");
  assert.equal(page.items[0].external_number, "20261223000001");
  const rows = [
    { id: a.id, version: 1, priority: "Urgent", category: "Wireless" },
    { id: b.id, version: 2, priority: "Low", category: "Phone" },
  ];
  await call("POST", "tickets/grid", { rows }, 409);
  assert.equal((await call("GET", "tickets/" + a.id)).priority, "Normal");
  rows[1].version = 1;
  await call("POST", "tickets/grid", { rows });
  assert.equal((await call("GET", "tickets/" + a.id)).priority, "Urgent");
  assert.equal(
    (await call("GET", "tickets/page?category=Wireless&sort=subject&asc=1"))
      .total,
    1,
  );
});
test("ticket page ordering is stable on equal timestamps and puts unassigned rows last in either direction", async (t) => {
  const { db, call } = await desk(t);
  await db.query(
    "insert into tickets(subject,requester_id,assignee_id) values ('A',1,null),('B',1,1),('C',1,null)",
  );
  const subjects = async (query: string) =>
    (await call("GET", "tickets/page?" + query)).items.map(
      (v: { subject: string }) => v.subject,
    );
  assert.deepEqual(await subjects("size=2"), ["C", "B"]);
  assert.deepEqual(await subjects("page=2&size=2"), ["A"]);
  for (const order of ["1", "0"])
    assert.deepEqual(await subjects("sort=assignee&asc=" + order), [
      "B",
      "C",
      "A",
    ]);
});

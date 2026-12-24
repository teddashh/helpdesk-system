import assert from "node:assert/strict";
import { test } from "node:test";
import { desk } from "./desk.js";

test("personal overdue counts the current day, pauses and preserves the responsible group after claim", async (t) => {
  const { call, db } = await desk(t);
  const team = await call("POST", "policy/teams", {
    name: "Plant",
    members: [1],
  });
  const { id } = await call("POST", "tickets", {
    subject: "Network",
    body: "Offline",
  });
  await call("POST", "triage", {
    items: [{ id, version: 1 }],
    group_id: team.id,
    assign: false,
  });
  await call("POST", "triage", { items: [{ id, version: 2 }], assign: true });
  await db.query(
    "update tickets set due_at=current_date::timestamptz where id=$1",
    [id],
  );
  const counts = async () => (await call("GET", "work")).counts;
  const page = async (filter: string) =>
    await call("GET", "tickets/page?filter=" + filter);
  assert.equal((await counts())["my-overdue"], 1);
  assert.equal((await page("my-overdue")).items[0].group_name, "Plant");
  assert.equal((await page("group")).total, 0);
  assert.equal((await page("team")).total, 1);
  await db.query("update tickets set paused_at=now()");
  assert.equal((await page("my-overdue")).total, 0);
  assert.equal((await counts()).overdue, 0);
});
test("priority response targets, ordered body routing and preview match a fresh ticket, blocked on historical imports", async (t) => {
  const { call, db, account } = await desk(t);
  const a = await account("agent"),
    b = await account("agent");
  const team = await call("POST", "policy/teams", {
    name: "Plant",
    members: [a.id],
  });
  const rule = {
    event: "created",
    contains: "VPN",
    match_field: "body",
    category: "Network",
    priority: "Urgent",
    team: team.id,
    name: "Outage",
    position: 5,
  };
  await call("POST", "policy/rules", {
    ...rule,
    name: "Other",
    position: 8,
    priority: "Normal",
  });
  await call("POST", "policy/rules", rule);
  await call("PUT", "policy/response", {
    Urgent: 15,
    High: 30,
    Normal: null,
    Low: null,
  });
  const body = {
    subject: "Connection",
    category: "Network",
    body: "VPN offline",
  };
  const preview = await call("POST", "policy/preview", body);
  assert.equal(preview.name, "Outage");
  assert.equal(preview.assignee, a.id);
  assert.equal(
    (await call("POST", "policy/preview", { ...body, category: "Printer" }))
      .name,
    null,
  );
  await call("POST", "policy/preview", body, 403, a.sid);
  const { id } = await call("POST", "tickets", body);
  const row = await call("GET", "tickets/" + id);
  assert.equal(row.group_id, team.id);
  assert.equal(row.priority, "Urgent");
  assert.equal(Date.parse(row.reply_due) - Date.parse(row.created_at), 900000);
  assert.equal((await call("GET", "tickets/page?filter=risk")).total, 1);
  await call("POST", "policy/rules", {
    event: "at_risk",
    name: "Alert",
    contains: "",
    owner: b.id,
  });
  assert.equal((await call("POST", "policy/run", {})).processed, 1);
  assert.equal((await call("POST", "policy/run", {})).processed, 0);
  assert.equal((await call("GET", "tickets/" + id)).assignee_id, b.id);
  await db.query("update users set active=false where id=$1", [a.id]);
  const next = await call("POST", "tickets", body);
  const waiting = await call("GET", "tickets/" + next.id);
  assert.equal(waiting.assignee_id, null);
  assert.equal(waiting.group_id, team.id);
  const client = await db.connect();
  try {
    await client.query("begin;set local relay.importing = 'on'");
    const legacy = (
      await client.query(
        "insert into tickets(subject,body,category,requester_id) values('Connection','VPN','Network',1) returning assignee_id,group_id,priority",
      )
    ).rows[0];
    assert.deepEqual(legacy, {
      assignee_id: null,
      group_id: null,
      priority: "Normal",
    });
  } finally {
    await client.query("rollback");
    client.release();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("calendar skips weekend and holiday across DST, stops pending and tracks first public staff response", async (t) => {
  const { db, call, account } = await desk(t);
  const u = await account();
  const config = {
    zone: "America/New_York",
    days: [1, 2, 3, 4, 5],
    start: 9,
    end: 17,
    holidays: ["2026-03-09"],
    pause: true,
    response: 60,
  };
  await call("PUT", "policy/calendar", config, 403, u.sid);
  await call("PUT", "policy/calendar", config);
  const {
    rows: [a],
  } = await db.query(
    "insert into tickets(subject,requester_id,priority,created_at) values('Time',$1,'Urgent','2026-03-06T21:00Z') returning *",
    [u.id],
  );
  assert.equal(a.due_at.toISOString(), "2026-03-10T14:00:00.000Z");
  assert.equal(a.reply_due.toISOString(), "2026-03-06T22:00:00.000Z");
  const p = "tickets/" + a.id;
  await call("PATCH", p, { status: "Pending", version: 1 });
  assert((await call("GET", p)).paused_at);
  await call("POST", p + "/messages", { body: "private", internal: true });
  assert.equal((await call("GET", p)).first_reply, null);
  await call("POST", p + "/messages", { body: "Details" }, 200, u.sid);
  assert.equal((await call("GET", p)).status, "Open");
  await call("POST", p + "/messages", { body: "Follow up" });
  const current = await call("GET", p);
  assert(current.first_reply);
  assert.equal(current.paused_at, null);
});
test("routing, macro and overdue escalation run against real tickets with idempotent jobs", async (t) => {
  const { db, call, account } = await desk(t);
  const a = await account("agent"),
    b = await account("agent");
  const team = await call("POST", "policy/teams", {
    name: "Network",
    members: [a.id],
  });
  await call("POST", "policy/rules", {
    name: "VPN",
    event: "created",
    contains: "vpn",
    team: team.id,
    priority: "High",
  });
  await call("POST", "policy/rules", {
    name: "Escalate",
    event: "overdue",
    contains: "",
    owner: b.id,
    priority: "Urgent",
  });
  const macro = await call("POST", "policy/rules", {
    name: "Ask",
    event: "macro",
    contains: "",
    reply: "Version?",
    status: "Pending",
  });
  const { id } = await call("POST", "tickets", {
    subject: "VPN",
    body: "broken",
  });
  const path = "tickets/" + id;
  const item = await call("GET", path);
  assert.equal(item.assignee_id, a.id);
  assert.equal(item.priority, "High");
  await db.query(
    "update tickets set due_at=now()-interval '1 hour' where id=$1",
    [id],
  );
  assert.equal((await call("POST", "policy/run", {})).processed, 1);
  assert.equal((await call("POST", "policy/run", {})).processed, 0);
  const next = await call("GET", path);
  assert.equal(next.assignee_id, b.id);
  await call(
    "POST",
    path + "/macro",
    { id: macro.id, version: next.version },
    200,
    a.sid,
  );
  assert.equal((await call("GET", path)).messages[0].body, "Version?");
  await call(
    "POST",
    path + "/macro",
    { id: macro.id, version: next.version },
    409,
  );
});

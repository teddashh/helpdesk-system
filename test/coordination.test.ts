import assert from "node:assert/strict";
import { test } from "node:test";
import { desk } from "./desk.js";

test("major incident updates isolate requesters and enforce audience and revision checks", async (t) => {
  const { call, account, db } = await desk(t);
  const user = await account(),
    other = await account();
  const create = async (requester_id: number) =>
    (
      await call("POST", "tickets", {
        subject: "Network",
        body: "Offline",
        requester_id,
      })
    ).id as number;
  const a = await create(user.id),
    b = await create(other.id),
    c = await create(other.id);
  const group = {
    title: "Private issue",
    items: [
      { id: a, version: 1 },
      { id: b, version: 1 },
    ],
  };
  await call("POST", "incidents", group, 403, user.sid);
  const { id } = await call("POST", "incidents", group);
  await call("POST", "incidents", group, 409);
  const path = "incidents/" + id;
  const linked = await call("POST", "incidents", {
    incident: id,
    version: 1,
    items: [{ id: c, version: 1 }],
  });
  const details = "tickets/" + a + "/coordination";
  await call("GET", details, undefined, 403, user.sid);
  assert.equal((await call("GET", details)).incident.members.length, 3);
  assert.equal(linked.version, 2);
  const update = {
    version: 2,
    impact: "Private impact",
    cause: "Private cause",
    workaround: "Private workaround",
    publicMessage: "Investigating",
    audience: [a, b, c],
    resolved: false,
  };
  await call("POST", path, update, 403, other.sid);
  await call("PATCH", "tickets/" + c, { version: 1, status: "Closed" });
  await call("POST", path, update, 409);
  const safe = { ...update, audience: [a, b] };
  const result = await call("POST", path, safe);
  assert.equal(result.posted, 2);
  await call("POST", path, safe, 409);
  assert.equal(
    (await db.query("select count(*)::int n from messages")).rows[0].n,
    2,
  );
  for (const [tid, sid] of [
    [a, user.sid],
    [b, other.sid],
  ] as const) {
    const row = await call("GET", "tickets/" + tid, undefined, 200, sid);
    assert.equal(row.messages.length, 1);
    assert.equal(row.messages[0].body, "Investigating");
    assert(!JSON.stringify(row).includes("Private"));
  }
  const state = (await call("GET", details)).incident;
  assert.equal(state.cause, "Private cause");
  assert.equal(state.updates[0].posted, 2);
  await call("POST", path, {
    ...safe,
    version: 3,
    publicMessage: "",
    audience: [],
    resolved: true,
  });
  assert.equal((await call("GET", "incidents")).length, 0);
  assert.equal((await call("GET", "tickets/" + a)).status, "Open");
});

test("handoff leaves a private note, follows activity and never acknowledges unseen changes", async (t) => {
  const { call, account } = await desk(t);
  const employee = await account(),
    agent = await account("agent");
  const { id } = await call("POST", "tickets", {
    subject: "Problem",
    body: "Check",
    requester_id: employee.id,
  });
  const ticket = "tickets/" + id;
  const path = ticket + "/coordination";
  const watch = async () => call("GET", path, undefined, 200, agent.sid);
  const count = async () =>
    (
      await call(
        "GET",
        "tickets/page?filter=attention",
        undefined,
        200,
        agent.sid,
      )
    ).total;
  const note = { assignee: agent.id, body: "Confidential details", version: 1 };
  await call("POST", path, note, 403, employee.sid);
  await call("POST", path, { ...note, assignee: employee.id }, 400);
  await call("POST", path, note);
  await call("POST", path, note, 409);
  assert.equal((await call("GET", ticket)).assignee_id, agent.id);
  assert.equal(
    (await call("GET", ticket, undefined, 200, employee.sid)).messages.length,
    0,
  );
  assert.equal(await count(), 1);
  const { activity } = await watch();
  await call(
    "POST",
    ticket + "/messages",
    { body: "Any news?" },
    200,
    employee.sid,
  );
  await call("PUT", path, { activity, following: true }, 409, agent.sid);
  await call(
    "PUT",
    path,
    { activity: (await watch()).activity, following: true },
    200,
    agent.sid,
  );
  assert.equal(await count(), 0);
  await call(
    "POST",
    ticket + "/messages",
    { body: "Resolved?" },
    200,
    employee.sid,
  );
  assert.equal(await count(), 1);
  assert.equal(
    (await call("GET", "work", undefined, 200, agent.sid)).counts.attention,
    1,
  );
  await call(
    "PUT",
    path,
    { activity: (await watch()).activity, following: false },
    200,
    agent.sid,
  );
  assert.equal(await count(), 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
const hr = {
  name: "People Services",
  prefix: "HR",
  template: "hr",
  locale: "en",
  inventory: false,
  knowledge: true,
  mail: "hr@example.test",
  categories: ["Leave"],
};
test("departments isolate identities, replies, assets, knowledge, reports and grant changes", async (t) => {
  const { call, db, app, account } = await desk(t);
  const it = await account("agent"),
    shared = await account(),
    hrAgent = await account();
  const { id: root } = await call("POST", "tickets", {
    subject: "Monitor",
    body: "Card",
    requester_id: shared.id,
  });
  await call("POST", "desks", hr, 403, it.sid);
  let w = await call("POST", "desks", hr, 201);
  assert.equal(w.id, 2);
  assert.equal(
    (await call("GET", "desks", undefined, 200, it.sid)).desks.length,
    1,
  );
  async function assign(email: string, role: string | null) {
    w = await call("PUT", "desks/2/members", {
      email,
      role,
      version: w.version,
    });
  }
  await assign(shared.email, "requester");
  await assign(hrAgent.email, "admin");
  const inject = async (
    sid: string,
    path: string,
    status = 200,
    body?: object,
    actor?: string,
  ) => {
    const res = await app.inject({
      url: "/d/2/api/" + path,
      method: body ? "POST" : "GET",
      payload: body,
      cookies: { sid },
      headers: actor ? { "x-workspace-user": actor } : {},
    });
    assert.equal(res.statusCode, status, path + " " + res.body.slice(0, 160));
    return res.json();
  };
  await inject(it.sid, "tickets", 403);
  await inject(it.sid, "me", 403);
  assert.equal((await inject(hrAgent.sid, "me")).role, "admin");
  assert.equal(
    (await call("GET", "me", undefined, 200, hrAgent.sid)).role,
    "requester",
  );
  await inject(hrAgent.sid, "users", 403, {});
  await inject(hrAgent.sid, "desks", 403, hr);
  await inject(
    hrAgent.sid,
    "tickets",
    401,
    { subject: "stale", body: "wrong desk" },
    hrAgent.id + ":admin",
  );
  await inject(hrAgent.sid, "assets", 403);
  await inject(hrAgent.sid, "portal/equipment", 403);
  assert.equal((await inject(shared.sid, "portal/catalog")).length, 2);
  assert.equal((await inject(shared.sid, "tickets")).length, 0);
  const { id: c } = await inject(shared.sid, "tickets", 200, {
    subject: "Confidential",
    body: "Leave",
  });
  assert.equal(c, root);
  await inject(hrAgent.sid, "tickets/" + c + "/messages", 200, {
    body: "sensitive",
    internal: true,
    file: {
      name: "review.txt",
      base64: Buffer.from("note").toString("base64"),
    },
  });
  assert.equal((await inject(hrAgent.sid, "tickets/page?q=%23HR-1")).total, 1);
  assert.equal(
    (await call("GET", "tickets/page?q=sensitive", undefined, 200, it.sid))
      .total,
    0,
  );
  assert.equal((await inject(shared.sid, "tickets/page?q=sensitive")).total, 0);
  await inject(shared.sid, "files/1", 404);
  await call("GET", "files/1", undefined, 404, it.sid);
  assert.equal((await inject(hrAgent.sid, "reports")).summary.total, 1);
  assert.equal((await call("GET", "tickets/" + root)).subject, "Monitor");
  assert.equal(
    (await inject(hrAgent.sid, "tickets/" + c)).subject,
    "Confidential",
  );
  assert.equal((await inject(hrAgent.sid, "users")).length, 3);
  const { Readable } = await import("node:stream");
  const payload = Readable.from(
    (async function* () {
      yield '{"body":"';
      await assign(hrAgent.email, null);
      yield 'revoked","internal":true}';
    })(),
  );
  const late = await app.inject({
    url: "/d/2/api/tickets/" + c + "/messages",
    method: "POST",
    payload,
    cookies: { sid: hrAgent.sid },
    headers: { "content-type": "application/json" },
  });
  assert.equal(late.statusCode, 403, late.body);
  assert.equal(
    (
      await (
        await app.desks.resolve(2)
      ).db.query("select from messages where body='revoked'")
    ).rowCount,
    0,
  );
  await inject(hrAgent.sid, "tickets", 403);
  await call(
    "PUT",
    "desks/2/members",
    { email: "desk@example.test", role: "agent", version: w.version },
    409,
  );
  await db.query("update users set active=false where id=$1", [shared.id]);
  await inject(shared.sid, "tickets", 401);
});

test("a blank primary can adopt a template once, upgrades preserve forms and workspace boundaries", async (t) => {
  const { call, db, app } = await desk(t);
  assert.equal((await call("GET", "desks")).desks[0].canInitialize, true);
  const setup = { ...hr, mail: null, locale: "zh-TW", version: 1 };
  await call("PUT", "desks/1/initialize", setup, 200);
  const primary = (await call("GET", "desks")).desks[0];
  assert.equal(primary.canInitialize, false);
  assert.equal(primary.template, "hr");
  assert.equal(primary.inventory, false);
  await call("GET", "assets", undefined, 403);
  await call(
    "PUT",
    "desks/1/initialize",
    { ...setup, version: primary.version },
    409,
  );
  const form = await call("GET", "portal/catalog");
  assert.equal(form.length, 2);
  assert.match(form[0].name, /\p{Script=Han}/u);
  const team = await call(
    "POST",
    "desks",
    { ...hr, template: "facilities", name: "Office", prefix: "FO", mail: null },
    201,
  );
  const local = (await app.desks.resolve(team.id)).db;
  const { migrate } = await import("../server/db.js");
  await migrate(db);
  assert.deepEqual(await call("GET", "portal/catalog"), form);
  assert.equal((await local.query("select * from portal_catalog")).rowCount, 2);
  assert.equal((await call("GET", "desks")).desks.length, 2);
});
test("adopting a template never overwrites an existing helpdesk", async (t) => {
  const { call } = await desk(t);
  await call("POST", "tickets", { subject: "Original", body: "Original" });
  assert.equal((await call("GET", "desks")).desks[0].canInitialize, false);
  await call(
    "PUT",
    "desks/1/initialize",
    { ...hr, mail: null, version: 1 },
    409,
  );
  assert.equal((await call("GET", "tickets/1")).subject, "Original");
});

test("a schedule running in another workspace cannot suppress an SLA escalation", async (t) => {
  const { call, app, db } = await desk(t);
  const d = await call("POST", "desks", hr, 201);
  const secondary = (await app.desks.resolve(d.id)).db;
  await secondary.query(
    "insert into desk_rules(name,event,contains,priority) values('Raise','overdue','','Urgent'); insert into tickets(requester_id,subject,body)values(1,'Payroll','Question'); update tickets set due_at=now()-interval '1 hour'",
  );
  const lock = await db.connect();
  try {
    await lock.query(
      "begin; select pg_advisory_xact_lock(739403),pg_advisory_xact_lock(739403,current_schema()::regnamespace::oid::int)",
    );
    const { escalate } = await import("../server/policy.js");
    assert.deepEqual(await escalate(secondary), { processed: 1 });
    assert.deepEqual(await escalate(secondary), { processed: 0 });
    assert.equal(
      (await secondary.query("select priority from tickets")).rows[0].priority,
      "Urgent",
    );
  } finally {
    await lock.query("rollback");
    lock.release();
  }
});

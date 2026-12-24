import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("connector requests cannot enable a disabled connector or bypass staff roles", async (t) => {
  const { call, db, account } = await desk(t);
  const a = await account("agent");
  await call("GET", "admin/sync", undefined, 403, a.sid);
  const path = "admin/sync";
  await call("POST", path, { name: "Intune", action: "run" }, 409);
  await db.query(
    "insert into integrations(name,state,message) values('Intune','ok','ok')",
  );
  await call("POST", path, { name: "Intune", action: "pause" });
  await call("POST", path, { name: "Intune", action: "run" }, 409);
  await call("POST", path, { name: "Intune", action: "resume" });
  await call("POST", path, { name: "Intune", action: "run" });
  assert((await call("GET", path)).controls[0].pending);
  await db.query(
    "insert into integrations(name,state,message) values('SharePoint','disabled','disabled')",
  );
  await call("POST", path, { name: "SharePoint", action: "run" }, 409);
});
test("only administrators can review a single unresolved identity and revoke a decision", async (t) => {
  const { call, db, account } = await desk(t);
  const a = await account("agent");
  const path = "admin/requester-reviews";
  await db.query(
    "insert into support_identity_reviews(scope,item_id,field,lookup_id) values ('tenant/site/list','82','ContactLookupId','43')",
  );
  const reviews = await call("GET", path);
  assert.equal(reviews.total, 1);
  const url = path + "/" + reviews.rows[0].id;
  const email = (await db.query("select email from users where role='agent'"))
    .rows[0].email;
  const decision = {
    version: 1,
    email,
    reason: "Confirmed against the directory",
  };
  await call("GET", path, undefined, 403, a.sid);
  await call("PUT", url, decision, 403, a.sid);
  await call("PUT", url, { ...decision, email: "missing@example.test" }, 409);
  await call("PUT", url, { ...decision, reason: " " }, 400);
  await call("PUT", url, decision);
  await call("PUT", url, decision, 409);
  assert.equal((await call("GET", path)).rows[0].email, email);
  await call("PUT", url, {
    version: 2,
    email: null,
    reason: "Directory correction",
  });
  assert.equal((await call("GET", path)).rows[0].email, null);
  assert.equal(
    (await db.query("select * from history where entity='sync'")).rowCount,
    2,
  );
});
test("operators can reach older intake failures, deliveries and connector reports independently", async (t) => {
  const { call, db } = await desk(t);
  await db.query(`insert into mailbox_jobs(scope,remote_id,received_at,state,attempts) select 'local',n,now(),'failed',8 from generate_series(1,51) n;
 insert into integration_runs(name,mode,state,summary) select 'Directory','audit','ok','{}' from generate_series(1,51);
 insert into tickets(subject,requester_id) select 'Case',id from users limit 1;
 insert into mail_queue(recipient,ticket_id,reason,attempts) select requester_id,id,'Notification',8 from tickets,generate_series(1,51)`);
  const path = "admin/sync?size=10&incoming=6&outgoing=6&reports=2";
  const a = await call("GET", path);
  assert.equal(a.mailIssues.length, 1);
  assert.equal(a.failed.length, 1);
  assert.equal(a.runs[0].id, 41);
  assert.deepEqual(a.totals, { incoming: 51, outgoing: 51, reports: 51 });
  await call("POST", "admin/mailbox/retry", { id: a.mailIssues[0].id });
  await call("POST", "admin/retry", { id: a.failed[0].id });
  assert.deepEqual((await call("GET", path)).totals, {
    incoming: 50,
    outgoing: 50,
    reports: 51,
  });
  await call("GET", "admin/sync?reports=0", undefined, 400);
});
test("launch checks separate SSO, portal links, mail, inventory mappings and a stalled bridge without leaking credentials", async (t) => {
  const { call, db, account } = await desk(t);
  const path = "admin/readiness";
  await call("GET", path, undefined, 403, (await account()).sid);
  const fresh = await call("GET", path);
  assert.equal(fresh.bridge, null);
  assert.equal(fresh.mapped.hardware, 0);
  await db.query(
    "insert into integrations(name,state,message,updated_at) values('Bridge','ok','done',now()-interval '8 minutes');insert into snipe_map values ('assets',20,2),('licenses',5,4),('users',6,7),('initial_state',20,2)",
  );
  const stalled = await call("GET", path);
  assert.equal(stalled.bridge, false);
  assert.deepEqual(stalled.mapped, { hardware: 1, licenses: 1, people: 1 });
  assert.equal(typeof stalled.sso, "boolean");
  assert.equal(JSON.stringify(stalled).includes("secret"), false);
  await db.query(
    "update integrations set updated_at=now() where name='Bridge'",
  );
  assert.equal((await call("GET", path)).bridge, true);
});

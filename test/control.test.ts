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

import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("device discrepancies support scoped paging, audited ownership and one ticket even under contention", async (t) => {
  const { db, account, call } = await desk(t);
  const staff = await account("agent"),
    employee = await account();
  const path = "assets/conflicts";
  await db.query(
    "insert into intune_conflicts(tenant,device_id,kind,detail) select 'tenant', 'PC-'||n,'Duplicate','Serial repeated' from generate_series(1,150) n",
  );
  await call("GET", path, undefined, 403, employee.sid);
  const list = await call("GET", path + "?page=6&q=Serial");
  assert.equal(list.total, 150);
  assert.equal(list.items.length, 25);
  const id = list.items[0].id;
  const change = {
    version: 1,
    assignee_id: staff.id,
    reason: "Check source",
    create: true,
  };
  const edit = path + "/" + id;
  await call("PUT", edit, change, 403, employee.sid);
  await call("PUT", edit, { ...change, assignee_id: employee.id }, 400);
  await call("PUT", edit, { ...change, reason: "" }, 400);
  const results = await Promise.allSettled([
    call("PUT", edit, change),
    call("PUT", edit, change),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  await call("PUT", edit, change, 409);
  const mine = await call(
    "GET",
    path + "?state=mine",
    undefined,
    200,
    staff.sid,
  );
  assert.equal(mine.total, 1);
  assert.ok(mine.items[0].ticket_id);
  assert.equal(
    (await db.query("select count(*)::int as n from tickets")).rows[0].n,
    1,
  );
  await call("PUT", edit, { ...change, version: 2 }, 409);
  await call("PUT", edit, {
    ...change,
    create: false,
    version: 2,
    reason: "Checked local record",
  });
  assert.equal((await call("GET", edit)).length, 2);
  await db.query("update intune_conflicts set resolved_at=now() where id=$1", [
    id,
  ]);
  await call("PUT", edit, { ...change, create: false, version: 3 }, 409);
  assert.equal((await call("GET", path + "?state=resolved")).total, 1);
});
test("historical tickets keep source outcomes and exclude unobserved clocks from metrics", async (t) => {
  const { db, call } = await desk(t);
  await db.query(`insert into tickets(subject,body,requester_id,status,created_at,imported_at,source_created_at,source_resolved_at,resolved_at)
 select 'Historical','Imported',1,'Resolved',now()-interval '4 hours',now(),
 case when n<3 then now()-interval '4 hours' end,case when n=1 then now()-interval '2 hours' end,case when n=1 then now()-interval '2 hours' end from generate_series(1,3)n`);
  const data = (await call("GET", "reports")).summary;
  assert.equal(data.total, 2);
  assert.equal(data.solved, 2);
  assert.equal(data.assessed, 0);
  assert.equal(data.hours, 2);
});

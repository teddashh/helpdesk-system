import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("expired or terminated licenses reject issue to a person, site and machine, but allow return and renewal", async (t) => {
  const { db, call, account } = await desk(t);
  const employee = await account();
  await db.query("insert into assets (tag,name) values ('PC','Device')");
  for (const field of ["termination_date", "expiration_date"]) {
    const { id } = await call(
      "POST",
      "assets",
      { tag: field, kind: "License", name: "Editor", quantity: 4 },
      201,
    );
    const path = "assets/" + id;
    await call("POST", path + "/checkout", {
      version: 1,
      user_id: employee.id,
    });
    await db.query(
      "update assets set details=jsonb_build_object($2::text,current_date) where id=$1",
      [id, field],
    );
    const row = await call("GET", path);
    assert.equal(row.available, 0);
    await call("PUT", "portal/equipment/" + id, { published: true });
    assert.equal(
      (
        await call(
          "GET",
          "portal/equipment?q=" + field,
          undefined,
          200,
          employee.sid,
        )
      ).length,
      0,
    );
    await call(
      "POST",
      "portal/equipment/" + id + "/request",
      { note: "Request" },
      409,
      employee.sid,
    );
    for (const target of [
      { user_id: employee.id },
      { target_location: "Depot" },
      { asset_id: 1 },
    ])
      await call("POST", path + "/checkout", { version: 2, ...target }, 409);
    await call("POST", path + "/checkin", {
      version: 2,
      allocation_id: row.allocations[0].id,
    });
    await call("PATCH", path, {
      version: 3,
      details: { [field]: "2099-01-01" },
    });
    await call("POST", path + "/checkout", {
      version: 4,
      user_id: employee.id,
    });
  }
});
test("renewal milestones are opt-in and update the same case exactly once", async (t) => {
  const { call, db, account } = await desk(t);
  const other = await account("agent");
  const path = "assets/renewals";
  await db.query(
    "insert into assets(tag,kind,name,details)values('L1','License','Studio',jsonb_build_object('expiration_date',current_date+6))",
  );
  await call("PUT", path, { enabled: true }, 403, other.sid);
  assert.equal((await call("POST", path, {})).processed, 0);
  await call("PUT", path, { enabled: true });
  await Promise.all([call("POST", path, {}), call("POST", path, {})]);
  assert.equal((await call("GET", path)).cases, 1);
  await call("POST", path, {});
  assert.equal(
    (await db.query("select count(*)::int as n from tickets")).rows[0].n,
    1,
  );
  await call("PUT", path, { enabled: false });
});

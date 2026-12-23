import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";

test("custodians are independent of access and holds prevent even indirect transfers", async (t) => {
  const { call, db, account } = await desk(t);
  const u = await account(),
    agent = await account("agent");
  await db.query(
    "update users set active=false, inventory_person=true where id=$1",
    [u.id],
  );
  assert.equal(
    (await call("GET", "users/options?custody=true")).some(
      (r: { id: number }) => r.id === u.id,
    ),
    true,
  );
  await call("GET", "work", undefined, 401, u.sid);
  const a = await call("POST", "assets", { tag: "LT", name: "Laptop" }, 201),
    p = "assets/" + a.id;
  const change = {
    service_state: "In service",
    legal_hold: true,
    version: 2,
    reason: "case 45",
  };
  await call("POST", p + "/checkout", { version: 1, user_id: u.id });
  assert.equal(
    (await call("GET", "users")).find((r: { id: number }) => r.id === u.id)
      .hardware,
    1,
  );
  await call("POST", p + "/lifecycle", change, 403, agent.sid);
  await call("POST", p + "/lifecycle", change);
  await call("POST", p + "/lifecycle", change, 409);
  const item = await call("GET", p);
  assert.equal(item.legal_hold, true);
  await db.query(
    "insert into held_observations(asset_id,version,presence) values($1,$2,'Missing')",
    [a.id, item.version],
  );
  assert.equal((await call("GET", p)).managed, "Missing");
  assert.equal((await call("GET", "assets/page?service=Missing")).total, 1);
  assert.equal((await call("GET", "assets/page?service=Legal+Hold")).total, 1);
  await call(
    "POST",
    p + "/checkin",
    { version: 3, allocation_id: item.allocations[0].id },
    409,
  );
  const l = await call(
    "POST",
    "assets",
    {
      tag: "LIC",
      kind: "License",
      name: "Editor",
    },
    201,
  );
  await call(
    "POST",
    "assets/" + l.id + "/checkout",
    { version: 1, asset_id: a.id },
    400,
  );
  await call("POST", p + "/lifecycle", {
    ...change,
    version: 3,
    legal_hold: false,
  });
  await call("POST", p + "/checkin", {
    version: 4,
    allocation_id: item.allocations[0].id,
  });
  await call("POST", p + "/lifecycle", {
    ...change,
    version: 5,
    legal_hold: false,
    service_state: "Archived",
  });
  await call("POST", p + "/checkout", { version: 6, user_id: u.id }, 409);
});

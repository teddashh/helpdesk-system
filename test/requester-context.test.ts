import assert from "node:assert/strict";
import { test } from "node:test";
import { desk } from "./desk.js";

test("ticket context pages devices and seats with no other owner's assignments or frozen telemetry", async (t) => {
  const { db, call, account } = await desk(t);
  const u = await account(),
    other = await account();
  const { id } = await call("POST", "tickets", {
    subject: "Editor",
    body: "Install",
    requester_id: u.id,
  });
  await db.query(
    "insert into assets(tag,name,assigned_to) select 'D'||lpad(n::text,2,'0'),'Device',$1 from generate_series(1,12)n",
    [u.id],
  );
  await db.query(
    "insert into assets(tag,name,assigned_to) values ('X','Other',$1)",
    [other.id],
  );
  await db.query(`insert into assets(tag,name,kind,quantity) values ('L','Editor','License',5);
    insert into allocations(asset_id,target_asset_id,quantity) values (14,1,1),(14,13,1);
    insert into license_positions(asset_id,seat,allocation_id) values (14,3,1),(14,4,2);
    update assets set legal_hold=true,details='{"intune.presence":"Missing","private":"do-not-expose"}' where id=1;
    insert into held_observations(asset_id,version,presence) values (1,1,'Managed');`);
  await db.query(
    "insert into allocations(asset_id,user_id,quantity) values (14,$1,1)",
    [u.id],
  );
  const path = "tickets/" + id + "/context";
  const data = await call("GET", path);
  assert.equal(data.hardwareCount, 12);
  assert.equal(data.equipment[0].legal_hold, true);
  assert.equal(data.equipment[0].managed, "Managed");
  assert.equal(data.licenseCount, 2);
  assert.equal(data.licenses[0].seat, 3);
  assert.equal(data.licenses[0].device, "D01");
  assert.equal(data.licenses[1].device, null);
  assert.doesNotMatch(JSON.stringify(data), /do-not-expose|Other/);
  const tail = await call("GET", path + "?devices=3");
  assert.deepEqual(
    tail.equipment.map((a: { tag: string }) => a.tag),
    ["D11", "D12"],
  );
  await call("GET", path + "?devices=-1", undefined, 400);
  await call("GET", path, undefined, 403, u.sid);
  await call("GET", path, undefined, 403, other.sid);
});

test("quick link checks current custody and ticket revision without altering any device", async (t) => {
  const { db, call, account } = await desk(t);
  const u = await account(),
    other = await account();
  const { id } = await call("POST", "tickets", {
    subject: "Dock",
    body: "Testing",
    requester_id: u.id,
  });
  await db.query(
    "insert into assets(tag,name,assigned_to) values ('A','Laptop',$1),('B','Laptop',$2)",
    [u.id, other.id],
  );
  const path = "tickets/" + id;
  const link = { version: 1, asset_id: 1, asset_version: 1 };
  await call("PATCH", path, link, 403, u.sid);
  await call("PATCH", path, { ...link, asset_id: 2 }, 409);
  await db.query("update assets set version=version+1 where id=1");
  await call("PATCH", path, link, 409);
  await call("PATCH", path, { ...link, asset_version: 2 });
  await call("PATCH", path, { ...link, asset_version: 2 }, 409);
  assert.equal((await call("GET", path)).asset_id, 1);
  assert.equal(
    (await db.query("select version from assets where id=1")).rows[0].version,
    2,
  );
});

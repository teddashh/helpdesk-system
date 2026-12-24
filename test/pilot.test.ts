import assert from "node:assert/strict";
import { test } from "node:test";
import { desk } from "./desk.js";
import { pilot } from "../server/pilot.js";
const device = {
  id: 41,
  asset_tag: "L-1",
  serial: "ABC529",
  model: { name: "Laptop" },
  assigned_to: null,
  status_label: { name: "Ready to Deploy", status_meta: "deployable" },
  deleted_at: null,
};
test("an offline inventory pilot admits one reviewed source and survives replay and concurrent approval", async (t) => {
  const { db } = await desk(t);
  for (const bad of [
    [device],
    { ...device, assigned_to: { id: 4 } },
    { ...device, status_label: { name: "Legal Hold" } },
    { ...device, deleted_at: "today" },
    { ...device, assigned_to: undefined },
  ]) {
    await assert.rejects(pilot(db, bad, ["preview"]));
  }
  const { digest } = await pilot(db, device, ["preview"]);
  const args = ["apply", digest];
  await assert.rejects(pilot(db, { ...device, serial: "changed" }, args));
  assert.equal(
    (await db.query("select count(*) from assets")).rows[0].count,
    "0",
  );
  const [a, b] = await Promise.all([
    pilot(db, device, args),
    pilot(db, device, args),
  ]);
  assert.equal(a.target, b.target);
  assert.ok(a.target);
  const second = { ...device, id: 43, asset_tag: "L-2", serial: "ABD432" };
  await assert.rejects(pilot(db, second, ["preview"]));
  const result = await db.query(
    "select tag,legal_hold,source_id from assets join snipe_map on id=target_id where source_table='assets'",
  );
  assert.deepEqual(result.rows, [
    { tag: "L-1", legal_hold: false, source_id: "41" },
  ]);
});
test("single-record inventory refuses an existing tag or serial even after preview", async (t) => {
  const { db } = await desk(t);
  const { digest } = await pilot(db, device, ["preview"]);
  await db.query(
    "insert into assets(tag,name,serial)values('other','Other','abc529')",
  );
  await assert.rejects(pilot(db, device, ["apply", digest]));
});

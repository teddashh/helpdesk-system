import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate } from "../server/db.js";
import { desk } from "./desk.js";

const original = process.env;
test.beforeEach(() => {
  process.env = {
    ...original,
    HELPDESK_NAME: "",
    HELPDESK_ORG: "",
    HELPDESK_LOGO_FILE: "",
  };
});
test.afterEach(() => {
  process.env = original;
});

test("public branding follows the default primary workspace across upgrades", async (t) => {
  const { app, db, call } = await desk(t);
  const primary = async () => (await call("GET", "me")).desk;
  assert.deepEqual((await app.inject("/brand.json")).json(), {
    name: "Helpdesk Helper",
    organization: "",
    logo: false,
  });
  const before = await primary();
  assert.equal(before.name, "Helpdesk Helper");
  await db.query("update service_desks set name='Relay Desk' where id=1");
  await migrate(db);
  await migrate(db);
  assert.deepEqual(await primary(), before);
  await db.query(
    "update service_desks set name='Customer Care',version=2 where id=1",
  );
  await migrate(db);
  assert.equal((await primary()).name, "Customer Care");
});

test("upgrading keeps an explicitly named desk and avoids duplicate names", async (t) => {
  const { db, call } = await desk(t);
  await db.query("update service_desks set name='Relay Desk' where id=1");
  await call(
    "POST",
    "desks",
    {
      name: "HELPDESK HELPER",
      template: "custom",
      prefix: "CS",
      mail: null,
      categories: [],
      inventory: false,
      knowledge: true,
    },
    201,
  );
  await migrate(db);
  assert.deepEqual(
    (await call("GET", "desks")).desks.map((d: { name: string }) => d.name),
    ["Relay Desk", "HELPDESK HELPER"],
  );
});

test("installation branding overrides the public name", async (t) => {
  process.env.HELPDESK_NAME = "IT Helpdesk";
  process.env.HELPDESK_ORG = "Test Group";
  const { app, db, call } = await desk(t);
  await migrate(db);
  assert.deepEqual((await app.inject("/brand.json")).json(), {
    name: "IT Helpdesk",
    organization: "Test Group",
    logo: false,
  });
  assert.equal((await call("GET", "me")).desk.name, "IT Helpdesk");
});

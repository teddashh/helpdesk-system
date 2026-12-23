import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { buildApp } from "../server/app.js";

async function fixture(t: TestContext) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(
    connectionString && new URL(connectionString).pathname.endsWith("_test"),
  );
  const schema = "portal_" + crypto.randomUUID().replaceAll("-", "");
  const db = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  await db.query("create schema " + schema);
  const password = crypto.randomUUID();
  const app = await buildApp(db, { email: "admin@example.org", password });
  t.after(async () => {
    await db.query("drop schema " + schema + " cascade");
    await app.close();
  });
  await db.query(
    "insert into users(name,email,role) values ('Ruth','ruth@example.org','requester'),('Mark','mark@example.org','agent'),('Paul','paul@example.org','requester')",
  );
  const cookie: Record<number, string> = {};
  for (let id = 1; id <= 4; id++) {
    const sid = crypto.randomUUID();
    const { createHash } = await import("node:crypto");
    await db.query(
      "insert into sessions values($1,$2,now()+interval '1 hour')",
      [createHash("sha256").update(sid).digest("hex"), id],
    );
    cookie[id] = "sid=" + sid;
  }
  async function call(
    user: number,
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    payload?: object,
    status = 200,
  ) {
    const r = await app.inject({
      method,
      url: "/api/" + path,
      headers: { cookie: cookie[user] },
      payload,
    });
    assert.equal(r.statusCode, status, path + " " + r.body.slice(0, 320));
    return r.json();
  }
  return { db, call };
}
test("service desk grants are scoped, immediately revocable and version checked", async (t) => {
  const { call } = await fixture(t);
  await call(2, "GET", "portal/permissions", undefined, 403);
  const initial = await call(3, "GET", "portal/access");
  assert.equal(initial.catalog, false);
  assert.equal(initial.knowledge, true);
  const grants = { ...initial, catalog: true, knowledge: false };
  delete grants.version;
  await call(3, "PUT", "portal/permissions/3", { version: 0, grants }, 403);
  await call(1, "PUT", "portal/permissions/2", { version: 0, grants }, 400);
  await call(1, "PUT", "portal/permissions/3", { version: 0, grants });
  await call(1, "PUT", "portal/permissions/3", { version: 0, grants }, 409);
  assert.equal((await call(3, "GET", "portal/access")).catalog, true);
  await call(
    3,
    "POST",
    "articles",
    { title: "Public", body: "Practice", internal: false },
    403,
  );
  await call(1, "PUT", "portal/permissions/3", {
    version: 1,
    grants: { ...grants, catalog: false },
  });
  assert.equal((await call(3, "GET", "portal/access")).catalog, false);
});

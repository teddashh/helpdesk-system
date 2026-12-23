import test from "node:test";
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { Pool } from "pg";
import { ZodError } from "zod";
import { assetRoutes } from "../server/assets.js";

async function inventory() {
  const schema = "inventory_" + randomBytes(8).toString("hex");
  const connectionString = process.env.TEST_DATABASE_URL;
  assert(
    connectionString,
    "Set TEST_DATABASE_URL to an isolated PostgreSQL database",
  );
  const db = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  await db.query("create schema " + schema);
  for (const file of ["schema", "inventory"])
    await db.query(await readFile("server/" + file + ".sql", "utf8"));
  const users = [
    { id: 1, name: "Support", email: "agent@example.org", role: "agent" },
    { id: 2, name: "Pat", email: "pat@example.org", role: "requester" },
    { id: 3, name: "Sam", email: "sam@example.org", role: "requester" },
  ] as const;
  for (const user of users)
    await db.query("insert into users(name,email,role) values($1,$2,$3)", [
      user.name,
      user.email,
      user.role,
    ]);
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.user = {
      ...users[Number(request.headers["x-user"]) - 1],
      active: true,
      version: 1,
    };
  });
  app.setErrorHandler((error, _, reply) => {
    const status =
      error instanceof ZodError
        ? 400
        : ((error as { statusCode?: number }).statusCode ?? 500);
    reply.code(status).send({ error: String(error) });
  });
  assetRoutes(app, db);
  const call = (
    path: string,
    payload?: Record<string, unknown>,
    user = 1,
    method: "GET" | "POST" | "PATCH" = payload ? "POST" : "GET",
  ) =>
    app.inject({
      method,
      url: "/api/assets" + path,
      payload,
      headers: { "x-user": String(user) },
    });
  const cleanup = async () => {
    await app.close();
    await db.query("drop schema " + schema + " cascade");
    await db.end();
  };
  return { db, call, cleanup };
}

test("hardware has a single assignee across concurrent requests, with private audit history", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  const created = await call("", {
    tag: "HD-41",
    name: "Lab laptop",
    details: { invoice: "private" },
  });
  assert.equal(created.statusCode, 201);
  const path = "/" + created.json().id;
  const race = await Promise.all(
    [0, 1].map(() => call(path + "/checkout", { version: 1, user_id: 2 })),
  );
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal((await call(path, undefined, 3)).statusCode, 404);
  assert.deepEqual((await call("", undefined, 3)).json(), []);
  assert.equal(
    (await call(path + "/audit", { version: 2 }, 2)).statusCode,
    403,
  );
  const own = (await call(path, undefined, 2)).json();
  assert.equal(own.status, "Deployed");
  assert.equal(own.assigned_to, 2);
  assert.deepEqual(own.history, []);
  assert.deepEqual(own.details, {});
  assert.equal(
    (
      await call(path + "/audit", {
        version: 2,
        note: "Checked",
        location: "Floor 3",
        next_audit: "2031-06-08",
      })
    ).statusCode,
    200,
  );
  const asset = (await call(path)).json();
  assert.equal(asset.available, 0);
  assert.equal(asset.history.length, 3);
  assert.equal(asset.location, "Floor 3");
  assert.equal(
    (
      await call(path + "/checkin", {
        version: 3,
        allocation_id: asset.allocations[0].id,
      })
    ).statusCode,
    200,
  );
  assert.equal((await call(path)).json().available, 1);
  assert.equal((await call(path, undefined, 2)).statusCode, 404);
});

test("quantity, permanent distributions, license returns and asset links enforce invariants", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  for (const kind of [
    "Hardware",
    "License",
    "Consumable",
    "Component",
    "Accessory",
  ]) {
    assert.equal(
      (
        await call("", {
          tag: kind,
          name: kind,
          kind,
          quantity: kind === "Hardware" ? 1 : 3,
        })
      ).statusCode,
      201,
    );
  }
  assert.equal(
    (await call("/1/checkout", { version: 1, asset_id: 1 })).statusCode,
    400,
  );
  assert.equal(
    (await call("/2/checkout", { version: 1, user_id: 2, quantity: 2 }))
      .statusCode,
    200,
  );
  assert.equal(
    (await call("/2/checkout", { version: 2, user_id: 3, quantity: 2 }))
      .statusCode,
    409,
  );
  assert.equal(
    (await call("/2", { version: 2, quantity: 1 }, 1, "PATCH")).statusCode,
    409,
  );
  assert.equal(
    (await call("/2/checkin", { version: 2, allocation_id: 1, quantity: 1 }))
      .statusCode,
    200,
  );
  assert.equal((await call("/2")).json().available, 2);
  assert.equal(
    (await call("/3/checkout", { version: 1, user_id: 2 })).statusCode,
    200,
  );
  assert.equal(
    (await call("/3/checkin", { version: 2, allocation_id: 2 })).statusCode,
    409,
  );
  assert.equal(
    (await call("/4/checkout", { version: 1, asset_id: 1, quantity: 3 }))
      .statusCode,
    200,
  );
  assert.equal(
    (await call("/1", { version: 1, status: "Retired" }, 1, "PATCH"))
      .statusCode,
    409,
  );
  assert.equal(
    (await call("/5/checkout", { version: 1, user_id: 2, quantity: 2 }))
      .statusCode,
    200,
  );
  assert.equal(
    (await call("/5/checkout", { version: 2, user_id: 3 })).statusCode,
    200,
  );
  assert.equal((await call("/5", undefined, 2)).json().allocations.length, 1);
  assert.equal(
    (await call("/5", { version: 3, location: "West" }, 1, "PATCH")).statusCode,
    200,
  );
  assert.equal((await call("/5")).json().location, "West");
});

test("equipment chains reject cycles and mixed assignments keep other target tags private", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  for (const tag of ["TV", "PC"]) await call("", { tag, name: tag });
  await call("", { tag: "SEAT", name: "Design", kind: "License", quantity: 4 });
  assert.equal(
    (await call("/1/checkout", { asset_id: 2, version: 1 })).statusCode,
    200,
  );
  assert.equal(
    (await call("/2/checkout", { asset_id: 1, version: 1 })).statusCode,
    409,
  );
  assert.equal(
    (await call("/3/checkout", { asset_id: 1, version: 1 })).statusCode,
    200,
  );
  assert.equal(
    (await call("/3/checkout", { user_id: 2, version: 2 })).statusCode,
    200,
  );
  assert.equal((await call("/3", undefined, 2)).json().assigned_name, null);
  assert.equal((await call("/1")).json().installed[0].tag, "SEAT");
  assert.equal(
    (
      await call(
        "/1",
        { version: 2, details: { "intune.deviceName": "Forged" } },
        1,
        "PATCH",
      )
    ).statusCode,
    400,
  );
});

test("returned non-reassignable licenses never replenish the deployable balance", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  assert.equal(
    (
      await call("", {
        name: "Lifetime",
        tag: "ONE",
        kind: "License",
        quantity: 2,
        details: { reassignable: "0" },
      })
    ).statusCode,
    201,
  );
  await call("/1/checkout", { user_id: 2, version: 1 });
  assert.equal(
    (await call("/1/checkin", { allocation_id: 1, version: 2 })).statusCode,
    200,
  );
  assert.equal((await call("/1")).json().available, 1);
  assert.equal(
    (await call("/1/checkout", { user_id: 3, quantity: 2, version: 3 }))
      .statusCode,
    409,
  );
});

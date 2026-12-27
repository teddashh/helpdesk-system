import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import files from "@fastify/static";
import { resolve } from "node:path";
import { buildApp } from "../server/app.js";
export async function desk(
  t: TestContext,
  entra?: Parameters<typeof buildApp>[2],
  teams?: Parameters<typeof buildApp>[3],
) {
  const url = process.env.TEST_DATABASE_URL;
  assert(url && new URL(url).pathname.endsWith("_test"));
  const schema = "desk_" + crypto.randomUUID().replaceAll("-", "");
  const db = new Pool({
    connectionString: url,
    options: "-c search_path=" + schema,
  });
  await db.query("create schema " + schema);
  const login = { email: "desk@example.test", password: crypto.randomUUID() };
  const app = await buildApp(db, login, entra, teams);
  if (entra && process.env.ENTRA_BROWSER === "1")
    await app.register(files, {
      root: resolve("dist/web"),
      list: false,
      redirect: false,
    });
  t.after(async () => {
    const { rows } = await db.query(
      "select namespace from service_desks where namespace is not null",
    );
    for (const row of rows) {
      assert.match(row.namespace, /^service_[a-f0-9]{32}$/);
      await db.query("drop schema " + row.namespace + " cascade");
    }
    await db.query("drop schema " + schema + " cascade");
    await app.close();
  });
  const admin = (
    await app.inject({ url: "/api/login", method: "POST", payload: login })
  ).cookies[0].value;
  async function call(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    body?: object,
    status = 200,
    sid = admin,
  ) {
    const result = await app.inject({
      method,
      url: "/api/" + path,
      cookies: { sid },
      payload: body,
    });
    assert.equal(
      result.statusCode,
      status,
      path + " " + result.body.slice(0, 180),
    );
    return result.json();
  }
  async function account(role = "requester") {
    const person = {
      email: crypto.randomUUID() + "@example.test",
      password: login.password,
    };
    const { id } = await call("POST", "users", {
      role,
      name: "Colleague",
      ...person,
    });
    const sid = (
      await app.inject({ url: "/api/login", method: "POST", payload: person })
    ).cookies[0].value;
    return { id, sid, ...person };
  }
  return { db, call, account, app };
}

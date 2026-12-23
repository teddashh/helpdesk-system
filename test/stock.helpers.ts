import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { Pool } from "pg";
import { ZodError } from "zod";
import { assetRoutes } from "../server/assets.js";

export async function inventory() {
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
  const app = Fastify({ bodyLimit: 7400000 });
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

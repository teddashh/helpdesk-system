import type { FastifyInstance } from "fastify";
import type { ServerResponse } from "node:http";
import type { Pool } from "pg";
import { createClient } from "redis";
import { fail } from "./db.js";
export async function attachRuntime(app: FastifyInstance, db: Pool) {
  const publisher = createClient({
    url: process.env.REDIS_URL,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 3500,
      reconnectStrategy: (n) => (n > 8 ? false : Math.min(200 * n, 2000)),
    },
  });
  const subscriber = publisher.duplicate();
  for (const client of [publisher, subscriber]) {
    client.on("error", () => console.error("Redis unavailable"));
    await client.connect();
  }
  const listeners = new Set<ServerResponse>();
  const broadcast = () => {
    for (const stream of listeners)
      if (!stream.write("data: refresh\n\n")) stream.end();
  };
  await subscriber.subscribe("relay:refresh", broadcast);
  app.get("/healthz", async () => {
    if (!subscriber.isReady || !publisher.isReady)
      fail(503, "Redis unavailable");
    await Promise.all([publisher.ping(), db.query("select 1")]);
    return { status: "ok" };
  });
  app.get("/api/events", async (_req, reply) => {
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "private,no-store",
      "x-accel-buffering": "no",
    });
    stream.write(": connected\n\n");
    listeners.add(stream);
    stream.once("close", () => listeners.delete(stream));
  });
  const heartbeat = setInterval(() => {
    for (const stream of listeners)
      if (!stream.write(": keepalive\n\n")) stream.end();
  }, 20000);
  app.addHook("onResponse", async (req, reply) => {
    if (
      reply.statusCode < 300 &&
      !req.url.endsWith("/presence") &&
      !["GET", "HEAD"].includes(req.method) &&
      !["/api/login", "/api/logout", "/api/password"].includes(req.url)
    )
      await publisher.publish("relay:refresh", "1").catch(broadcast);
  });
  app.addHook("preClose", async () => {
    clearInterval(heartbeat);
    for (const stream of listeners) stream.end();
  });
  app.addHook("onClose", async () => {
    for (const client of [subscriber, publisher])
      if (client.isOpen) client.destroy();
  });
  return broadcast;
}

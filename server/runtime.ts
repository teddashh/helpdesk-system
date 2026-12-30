import type { FastifyInstance } from "fastify";
import type { Socket } from "node:net";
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
  // Browsers can preconnect after cancelling a stream. Node's idle HTTP
  // cleanup does not include TCP sockets that have never sent a request.
  const preconnected = new Set<Socket>();
  app.server.on("connection", (socket) => {
    preconnected.add(socket);
    socket.once("close", () => preconnected.delete(socket));
  });
  app.server.on("request", (req) => {
    preconnected.delete(req.socket);
  });
  const listeners = new Map<ServerResponse, number>();
  const broadcast = (id: number) => {
    for (const [stream, desk] of listeners)
      if ((id === 0 || desk === id) && !stream.write("data: refresh\n\n"))
        stream.end();
  };
  await subscriber.subscribe("relay:refresh", (message) =>
    broadcast(Number(message)),
  );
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
    listeners.set(stream, _req.deskId);
    stream.once("close", () => listeners.delete(stream));
  });
  const heartbeat = setInterval(() => {
    for (const stream of listeners.keys())
      if (!stream.write(": keepalive\n\n")) stream.end();
  }, 20000);
  app.addHook("onResponse", async (req, reply) => {
    if (
      reply.statusCode < 300 &&
      !req.url.endsWith("/presence") &&
      !["GET", "HEAD"].includes(req.method) &&
      !["/api/login", "/api/logout", "/api/password"].includes(req.url)
    ) {
      const path = req.routeOptions.url ?? "";
      // Do not refresh every open queue for queries from a single user.
      if (
        path === "/api/assistant" ||
        (path === "/mcp/:id/tools" &&
          !String((req.body as { tool: string }).tool).startsWith("propose_"))
      )
        return;
      if (
        path.startsWith("/support/") &&
        !path.includes("/tickets") &&
        !path.endsWith("/submit")
      )
        return;
      const id = /^\/api\/(users|desks)(\/|$)/.test(path)
        ? 0
        : path.startsWith("/hooks/desks/") || path.startsWith("/support/")
          ? Number((req.params as { desk: string }).desk)
          : req.deskId;
      await publisher
        .publish("relay:refresh", String(id))
        .catch(() => broadcast(id));
    }
  });
  app.addHook("preClose", async () => {
    clearInterval(heartbeat);
    for (const socket of preconnected) if (!socket.bytesRead) socket.destroy();
    for (const stream of listeners.keys()) stream.end();
  });
  app.addHook("onClose", async () => {
    for (const client of [subscriber, publisher])
      if (client.isOpen) client.destroy();
  });
  return broadcast;
}

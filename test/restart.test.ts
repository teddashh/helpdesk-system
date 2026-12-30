import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, createConnection } from "node:net";
import { test } from "node:test";
import { Pool } from "pg";

async function loopbackPort() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  socket.close();
  await once(socket, "close");
  assert.ok(address && typeof address !== "string");
  return address.port;
}

test("the built server preserves the winning edit, session and exact upload across restart", async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "");
  assert.ok(url.pathname.endsWith("_test"));
  const schema = "restart_" + randomUUID().replaceAll("-", "");
  const db = new Pool({ connectionString: url.href });
  const login = { email: "restart@example.test", password: randomUUID() };
  let root = "",
    cookie = "";
  let processExit: Promise<unknown[]> | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  async function stop() {
    if (!child || !processExit) return;
    child.kill("SIGTERM");
    const deadline = setTimeout(() => child?.kill("SIGKILL"), 20000);
    const result = await processExit.finally(() => clearTimeout(deadline));
    child = undefined;
    assert.deepEqual(result, [0, null], "graceful SIGTERM");
  }
  t.after(async () => {
    try {
      await stop();
    } finally {
      try {
        await db.query("drop schema if exists " + schema + " cascade");
      } finally {
        await db.end();
      }
    }
  });
  await db.query("create schema " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  async function start() {
    const port = await loopbackPort();
    root = "http://127.0.0.1:" + port;
    const server = spawn(process.execPath, ["dist/server/main.js"], {
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        DATABASE_URL: url.href,
        REDIS_URL: process.env.REDIS_URL,
        ADMIN_EMAIL: login.email,
        ADMIN_PASSWORD: login.password,
        HOST: "127.0.0.1",
        PORT: String(port),
        PUBLIC_URL: root,
      },
    });
    child = server;
    processExit = once(server, "exit");
    const [message] = await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(30000) }),
      processExit,
    ]);
    assert.ok(Buffer.isBuffer(message), "Server exited before listening");
    const health = await fetch(root + "/healthz", {
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });
  }
  async function request(path: string, method = "GET", input?: object) {
    return fetch(root + "/api/" + path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(input ? { "content-type": "application/json", origin: root } : {}),
      },
      body: input ? JSON.stringify(input) : undefined,
      signal: AbortSignal.timeout(30000),
    });
  }
  await start();
  const signedIn = await request("login", "POST", login);
  assert.equal(signedIn.status, 200);
  const { id: actor } = await signedIn.json();
  cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.ok(cookie.startsWith("sid="));
  const stream = await request("events");
  assert.equal(stream.status, 200);
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  async function readEvent(token: string) {
    let frame = "";
    while (!frame.includes(token)) {
      const { value, done } = await reader.read();
      assert.ok(!done, "event stream ended before " + token);
      frame += value;
    }
  }
  await readEvent(": connected\n\n");
  const bytes = randomBytes(5 * 1024 * 1024);
  const open = (data: Buffer) =>
    request("tickets", "POST", {
      subject: "Network capture",
      body: "VPN drops",
      file: { name: "capture.bin", base64: data.toString("base64") },
    });
  const oversized = await open(Buffer.concat([bytes, Buffer.from([0])]));
  assert.equal(oversized.status, 413);
  await oversized.body?.cancel();
  const ticket = await open(bytes);
  assert.equal(ticket.status, 200);
  const { id } = await ticket.json();
  await readEvent("data: refresh\n\n");
  await reader.cancel();
  const path = "tickets/" + id;
  const detail = await (await request(path)).json();
  const outcomes = await Promise.all(
    ["High", "Urgent"].map(async (priority) => {
      const response = await request(path, "PATCH", {
        version: detail.version,
        priority,
      });
      await response.arrayBuffer();
      return { priority, status: response.status };
    }),
  );
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
  const winner = outcomes.find((r) => r.status === 200)!.priority;
  // A browser may preconnect a replacement socket after cancelling SSE.
  // Keep it idle throughout shutdown and verify it cannot hold the process open.
  const idle = createConnection(Number(new URL(root).port), "127.0.0.1");
  await once(idle, "connect");
  const disconnected = once(idle, "close");
  assert.equal((await request("me")).status, 200);
  await stop();
  await disconnected;
  assert.deepEqual(
    (await db.query("select priority,version from " + schema + ".tickets"))
      .rows,
    [{ priority: winner, version: detail.version + 1 }],
  );
  await start();
  assert.equal((await (await request("me")).json()).id, actor);
  const recovered = await (await request(path)).json();
  assert.equal(recovered.priority, winner);
  assert.equal(recovered.version, detail.version + 1);
  assert.equal(recovered.messages.length, 1);
  assert.equal(recovered.messages[0].filename, "capture.bin");
  const file = await request("files/" + recovered.messages[0].id);
  assert.equal(file.status, 200);
  assert.ok(
    Buffer.from(await file.arrayBuffer()).equals(bytes),
    "attachment bytes changed",
  );
});

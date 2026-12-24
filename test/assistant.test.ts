import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { desk } from "./desk.js";
test("knowledge retrieval isolates tickets, private notes and unpublished articles and tolerates provider outages", async (t) => {
  const { call, db, account } = await desk(t);
  const user = await account(),
    other = await account();
  await db.query(
    "insert into articles(title,body,internal,stage) values ('VPN connection','Use the network client.',false,'published'),('VPN','vault-only',true,'published'),('VPN','draft',false,'draft'),('列印問題','重新連接印表機',false,'published')",
  );
  const ticket = (
    await call("POST", "tickets", {
      subject: "VPN",
      body: "VPN connection",
      requester_id: user.id,
    })
  ).id;
  await call("POST", "tickets/" + ticket + "/messages", {
    body: "sensitive",
    internal: true,
  });
  await call("POST", "assistant", { ticket }, 404, other.sid);
  const a = await call("POST", "assistant", { ticket });
  assert.equal(a.sources.length, 1);
  assert.match(a.answer, /client/);
  assert.equal(
    (await call("POST", "assistant", { question: "列印" })).answer,
    "重新連接印表機",
  );
  assert.equal(
    (await call("POST", "assistant", { question: "zzyyy" })).sources.length,
    0,
  );
  let received = "",
    fail = false;
  const server = createServer(async (req, res) => {
    for await (const chunk of req) received += chunk;
    assert.equal(req.headers.authorization, "Bearer local-test");
    assert.equal(req.url, "/v1/chat/completions");
    if (fail) res.writeHead(503);
    res.end(
      JSON.stringify({
        choices: [{ message: { content: "Connect with the client." } }],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    for (const key of ["AI_BASE_URL", "AI_KEY", "AI_MODEL", "AI_DAILY_LIMIT"])
      delete process.env[key];
  });
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  process.env.AI_BASE_URL = "http://127.0.0.1:" + addr.port + "/v1";
  process.env.AI_KEY = "local-test";
  process.env.AI_MODEL = "test";
  process.env.AI_DAILY_LIMIT = "2";
  const generated = await call("POST", "assistant", { ticket });
  assert.equal(generated.answer, "Connect with the client.");
  assert.match(received, /network client/);
  assert.doesNotMatch(received, /vault-only|sensitive|draft/);
  fail = true;
  assert.equal((await call("POST", "assistant", { ticket })).mode, "offline");
  assert.equal((await call("POST", "assistant", { ticket })).mode, "limit");
  const path = "assistant/status";
  const policy = { enabled: true, daily: 10, monthly: 3, version: 1 };
  await call("PUT", path, policy, 403, user.sid);
  await call("PUT", path, { ...policy, monthly: -1 }, 400);
  await call("PUT", path, policy);
  await call("PUT", path, policy, 409);
  fail = false;
  await db.query(
    "insert into assistant_usage select user_id,(date_trunc('month',now() at time zone 'UTC')::date-1),1000 from assistant_usage",
  );
  const simultaneous = await Promise.all(
    Array.from({ length: 5 }, () => call("POST", "assistant", { ticket })),
  );
  assert.equal(simultaneous.filter((r) => r.mode === "generated").length, 1);
  assert.equal(simultaneous.filter((r) => r.mode === "limit").length, 4);
  const status = await call("GET", path);
  assert.equal(status.monthCalls, 3);
  assert.equal(status.calls, 3);
  assert.equal(
    (await call("POST", "assistant", { ticket }, 200, user.sid)).mode,
    "generated",
  );
  await call("PUT", path, { ...policy, version: 2, enabled: false });
  const fallback = await call("POST", "assistant", { ticket }, 200, user.sid);
  assert.equal(fallback.mode, "article");
  assert.equal((await call("GET", path)).calls, 4);
});
test("long guides cite the specific matching lines and only summarize unmatched counts", async (t) => {
  const { call, db } = await desk(t);
  const body =
    "Parking instructions.\n".repeat(170) +
    "\n## Repair\nE77463 requires a port reset.\n" +
    "Appendix\n".repeat(250);
  await db.query(
    "insert into articles(title,body,internal,stage)values('Network manual',$1,false,'published')",
    [body],
  );
  const result = await call("POST", "assistant", { question: "E77463" });
  assert.match(result.answer, /port reset/);
  assert.ok(result.answer.length <= 2200);
  const source = result.sources[0];
  assert.ok(source.line > 1 && source.line <= 173);
  assert.equal(body.slice(source.start, source.end), result.answer);
  await call("POST", "assistant", { question: "zzqqxy" });
  const usage = await call("GET", "assistant/status");
  assert.equal(usage.unmatched, 1);
  assert.doesNotMatch(JSON.stringify(usage), /zzqqxy/);
});

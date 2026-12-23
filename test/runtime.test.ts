import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { SMTPServer } from "smtp-server";
import { buildApp } from "../server/app.js";
import { attachRuntime } from "../server/runtime.js";
import { dispatch } from "../server/mail.js";
test("HTTP session receives Redis event and mail survives an SMTP rejection", async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url && new URL(url).pathname.endsWith("_test"));
  let received = "",
    deny = true;
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS", "AUTH"],
    onData(stream, _session, cb) {
      stream.on("data", (part) => {
        if (!deny) received += part;
      });
      stream.on("end", () => cb(deny ? new Error("server busy") : null));
    },
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  t.after(() => smtp.close());
  const addr = smtp.server.address();
  assert.ok(addr && typeof addr === "object");
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(addr.port),
    SMTP_FROM: "desk@example.test",
  });
  const db = new Pool({ connectionString: url });
  const account = {
    email: "admin@example.test",
    password: "test passphrase only",
  };
  const app = await buildApp(db, account);
  await attachRuntime(app, db);
  const root = await app.listen({ port: 0, host: "127.0.0.1" });
  t.after(() => app.close());
  assert.equal((await fetch(root + "/healthz")).status, 200);
  const login = await app.inject({
    url: "/api/login",
    method: "POST",
    payload: account,
  });
  const cookie = "sid=" + login.cookies[0].value;
  const stream = await fetch(root + "/api/events", {
    headers: { cookie },
    signal: AbortSignal.timeout(8000),
  });
  const reader = stream.body!.getReader();
  await reader.read();
  const {
    rows: [person],
  } = await db.query(
    "insert into users(name,email,role) values ('Mailbox',$1,'requester') returning id",
    [crypto.randomUUID() + "@example.test"],
  );
  const created = await app.inject({
    method: "POST",
    url: "/api/tickets",
    headers: { cookie },
    payload: { requester_id: person.id, subject: "Printer", body: "No ink" },
  });
  assert.equal(created.statusCode, 200);
  assert.match(
    new TextDecoder().decode((await reader.read()).value),
    /data: refresh/,
  );
  await reader.cancel();
  const tid = created.json().id;
  await dispatch(db);
  assert.equal(
    (
      await db.query("select attempts from mail_queue where ticket_id=$1", [
        tid,
      ])
    ).rows[0].attempts,
    1,
  );
  deny = false;
  await db.query("update mail_queue set next_try=now() where ticket_id=$1", [
    tid,
  ]);
  await dispatch(db);
  assert.match(received, new RegExp("New ticket #" + tid));
  assert.ok(
    (await db.query("select sent_at from mail_queue where ticket_id=$1", [tid]))
      .rows[0].sent_at,
  );
});

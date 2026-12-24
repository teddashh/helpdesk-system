import { test, type TestContext } from "node:test";
import { strict as assert } from "node:assert";
import { createTransport } from "nodemailer";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";
import { desk } from "./desk.js";
import { dispatch } from "../server/mail.js";

async function mailbox(t: TestContext) {
  const inbox: Buffer[] = [];
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["AUTH", "STARTTLS"],
    onData(stream, _session, done) {
      const parts: Buffer[] = [];
      stream.on("data", (part) => parts.push(part));
      stream.on("end", () => {
        inbox.push(Buffer.concat(parts));
        done();
      });
    },
  });
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  t.after(() => smtp.close());
  const addr = smtp.server.address();
  assert(addr && typeof addr === "object");
  const token = crypto.randomUUID(),
    address = "desk@example.org";
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_FROM: address,
    SMTP_PORT: String(addr.port),
    INBOUND_TOKEN: token,
    INBOUND_ADDRESS: address,
  });
  const env = await desk(t);
  const endpoint = await env.app.listen({ host: "127.0.0.1", port: 0 });
  return { ...env, inbox, endpoint, token, address };
}

const files = ["one", "two", "three"].map((v, i) => ({
  name: i < 2 ? "same.txt" : "第三.txt",
  base64: Buffer.from(v).toString("base64"),
}));

test("one inbound message and one SMTP notification retain every attachment across duplicate mail, split and merge", async (t) => {
  const { inbox, token, address, endpoint, call, account, db } =
    await mailbox(t);
  const requester = await account(),
    agent = await account("agent");
  const mailer = createTransport({ streamTransport: true, buffer: true });
  async function receive(reply: boolean) {
    const { message } = await mailer.sendMail({
      from: requester.email,
      to: address,
      subject: "Laptop",
      text: reply ? "Files\n> History" : "Initial",
      messageId: reply ? "<reply@example.test>" : "<initial@example.test>",
      inReplyTo: reply ? "<initial@example.test>" : undefined,
      attachments: reply
        ? files.map((f) => ({
            filename: f.name,
            content: Buffer.from(f.base64, "base64"),
          }))
        : [],
    });
    assert(Buffer.isBuffer(message));
    const r = await fetch(endpoint + "/hooks/mail", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "x-verified-sender": requester.email,
        "content-type": "message/rfc822",
      },
      body: new Uint8Array(message),
    });
    assert.equal(r.status, 200);
    return await r.json();
  }
  const { id } = await receive(false);
  await db.query("update tickets set assignee_id=$1 where id=$2", [
    agent.id,
    id,
  ]);
  await dispatch(db);
  inbox.length = 0;
  await receive(true);
  assert.equal((await receive(true)).duplicate, true);
  await dispatch(db);
  const thread = await call("GET", "tickets/" + id);
  assert.equal(thread.messages.length, 1);
  assert.deepEqual(
    thread.messages[0].files.map((f: { filename: string }) => f.filename),
    files.map((f) => f.name),
  );
  assert.equal(inbox.length, 1);
  const parsed = await simpleParser(inbox[0]);
  assert.deepEqual(
    parsed.attachments.map((f) => f.content.toString("base64")),
    files.map((f) => f.base64),
  );
  const child = await call("POST", "tickets/" + id + "/relations", {
    mode: "split",
    message: thread.messages[0].id,
    subject: "Child",
  });
  assert.equal(
    (await call("GET", "tickets/" + child.id)).messages[0].files.length,
    3,
  );
  await call("POST", "tickets/" + id + "/relations", {
    mode: "merge",
    target: child.id,
    version: thread.version,
  });
  const merged = await call("GET", "tickets/" + child.id);
  assert.equal(
    merged.messages.filter((m: { files: unknown[] }) => m.files.length === 3)
      .length,
    2,
  );
});

test("web uploads bind downloads to the ticket and note visibility and enforce aggregate limits", async (t) => {
  const { call, account, app } = await desk(t),
    user = await account(),
    other = await account();
  const create = { subject: "Broken", body: "Screen", files };
  const { id } = await call("POST", "tickets", create, 200, user.sid);
  const path = "tickets/" + id + "/messages";
  const initial = (await call("GET", "tickets/" + id, undefined, 200, user.sid))
    .messages[0];
  const publicReply = await call("POST", path, { body: "", files });
  const secret = await call("POST", path, {
    body: "Review",
    files,
    internal: true,
  });
  const get = (message: number, pos: number, sid: string) =>
    app.inject({
      method: "GET",
      url: "/api/files/" + message + "?position=" + pos,
      cookies: { sid },
    });
  assert.equal((await get(initial.id, 2, user.sid)).body, "two");
  assert.equal((await get(publicReply.id, 3, user.sid)).body, "three");
  assert.equal((await get(publicReply.id, 3, other.sid)).statusCode, 404);
  assert.equal((await get(publicReply.id, 4, user.sid)).statusCode, 404);
  assert.equal((await get(secret.id, 2, user.sid)).statusCode, 404);
  await call("POST", path, { body: "", files, file: files[0] }, 400);
  await call("POST", path, { body: "", files: Array(11).fill(files[0]) }, 400);
  const limit = Buffer.alloc(5 * 1024 * 1024).toString("base64");
  await call(
    "POST",
    path,
    { body: "", files: [files[0], { name: "limit.txt", base64: limit }] },
    413,
  );
  assert.equal((await call("GET", "tickets/" + id)).messages.length, 3);
});

test("skips are not SMTP receipts and a verified bounce is idempotent and manually retryable", async (t) => {
  const { db, call, account, endpoint, token, inbox } = await mailbox(t);
  const user = await account(),
    agent = await account("agent");
  const { id } = await call("POST", "tickets", {
    subject: "Screen",
    body: "Flicker",
    requester_id: user.id,
    assignee_id: agent.id,
  });
  await db.query("update tickets set assignee_id=null where id=$1", [id]);
  await dispatch(db);
  await dispatch(db);
  assert.equal(inbox.length, 1);
  const pending = await db.query(
    "select sent_at from mail_queue where recipient=$1",
    [agent.id],
  );
  assert.equal(pending.rows[0].sent_at, null);
  const report = "tickets/" + id + "/delivery";
  await call("GET", report, undefined, 403, user.sid);
  const initial = await call("GET", report);
  assert.deepEqual(initial.rows.map((r: { state: string }) => r.state).sort(), [
    "accepted",
    "cancelled",
  ]);
  const sent = await simpleParser(inbox[0]);
  const bounce = async (recipient: string, bearer: string = token) =>
    await fetch(endpoint + "/hooks/mail/bounce", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + bearer,
      },
      body: JSON.stringify({
        recipient,
        messageId: sent.messageId,
        status: "5.1.1",
      }),
    });
  assert.equal((await bounce(user.email, "unknown")).status, 401);
  assert.equal((await bounce(agent.email)).status, 404);
  assert.equal((await bounce(user.email)).status, 200);
  assert.equal((await bounce(user.email)).status, 200);
  assert.equal(
    (await db.query("select count(*)::int n from tickets")).rows[0].n,
    1,
  );
  const jobs = (await call("GET", "admin/sync")).failed;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].bounce_status, "5.1.1");
  await call("POST", "admin/retry", { id: jobs[0].id }, 403, agent.sid);
  await call("POST", "admin/retry", { id: jobs[0].id });
  await call("POST", "admin/retry", { id: jobs[0].id }, 409);
  await dispatch(db);
  assert.equal(inbox.length, 2);
  assert.notEqual((await simpleParser(inbox[1])).messageId, sent.messageId);
  assert.equal((await call("GET", "admin/sync")).failed.length, 0);
  assert.equal(
    (await call("GET", report)).rows.filter(
      (r: { state: string }) => r.state === "bounced",
    ).length,
    1,
  );
});

test("verified receipts set the SLA origin and future timestamps are refused", async (t) => {
  const { endpoint, address, token, account, call } = await mailbox(t);
  const user = await account();
  const origin = new Date(Date.now() - 3 * 3600000).toISOString();
  const submit = (received: string) =>
    fetch(endpoint + "/hooks/mail", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "x-verified-sender": user.email,
        "content-type": "message/rfc822",
        "x-verified-received-at": received,
      },
      body: [
        "From: " + user.email,
        "To: " + address,
        "Date: Wed, 01 Jan 2020 00:00:00 +0000",
        "Subject: out",
        "Message-ID: <issued@example.test>",
        "",
        "Remote",
      ].join("\r\n"),
    });
  assert.equal(
    (await submit(new Date(Date.now() + 86400000).toISOString())).status,
    400,
  );
  const r = await submit(origin);
  const ticket = await call("GET", "tickets/" + (await r.json()).id);
  assert.equal(ticket.created_at, origin);
  assert.equal(Date.parse(ticket.reply_due) - Date.parse(origin), 3600000);
});

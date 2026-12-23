import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createTransport } from "nodemailer";
import { SMTPServer } from "smtp-server";
import { desk } from "./desk.js";
test("a trusted SMTP relay threads replies, validates custody and deduplicates retries", async (t) => {
  const key = randomUUID();
  process.env.INBOUND_TOKEN = key;
  process.env.INBOUND_ADDRESS = "it@example.test";
  const { db, call, account, app } = await desk(t);
  const employee = await account();
  const other = await account();
  const root = await app.listen({ host: "127.0.0.1", port: 0 });
  const endpoint = root + "/hooks/mail";
  const statuses: number[] = [];
  const serve = new SMTPServer({
    authOptional: true,
    disabledCommands: ["AUTH", "STARTTLS"],
    onData(stream, session, done) {
      const bytes: Buffer[] = [];
      stream.on("data", (data) => bytes.push(data));
      stream.on("end", async () => {
        const result = await fetch(endpoint, {
          method: "POST",
          headers: {
            authorization: "Bearer " + key,
            "content-type": "message/rfc822",
            "x-verified-sender":
              (session.envelope.mailFrom &&
                session.envelope.mailFrom.address) ||
              "",
          },
          body: Buffer.concat(bytes),
        });
        statuses.push(result.status);
        done();
      });
    },
  });
  await new Promise<void>((resolve) => serve.listen(0, "127.0.0.1", resolve));
  t.after(() => serve.close());
  const addr = serve.server.address();
  assert(addr && typeof addr === "object");
  const smtp = createTransport({
    host: "127.0.0.1",
    port: addr.port,
    secure: false,
  });
  const envelope = {
    from: employee.email,
    to: process.env.INBOUND_ADDRESS,
    subject: "Issue",
    text: "Need help",
    messageId: "<first@test.org>",
  };
  await smtp.sendMail(envelope);
  assert.deepEqual(statuses, [200]);
  await smtp.sendMail(envelope);
  const reply = {
    ...envelope,
    messageId: "<reply@test.org>",
    inReplyTo: envelope.messageId,
    text: "Details",
    attachments: [{ filename: "detail.txt", content: "trace" }],
  };
  await smtp.sendMail(reply);
  await smtp.sendMail({
    ...reply,
    from: other.email,
    messageId: "<other@test.org>",
  });
  assert.deepEqual(statuses, [200, 200, 200, 403]);
  assert.equal((await db.query("select * from tickets")).rowCount, 1);
  const thread = await call("GET", "tickets/1", undefined, 200, employee.sid);
  assert.equal(thread.messages.length, 1);
  assert.equal(thread.messages[0].filename, "detail.txt");
  assert.equal(thread.messages[0].body, "Details");
  assert.equal(
    (
      await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "message/rfc822" },
        body: "unauthorized",
      })
    ).status,
    401,
  );
});

test("a verified HTML-only message becomes a plain text ticket with decoded entities", async (t) => {
  const key = randomUUID();
  process.env.INBOUND_TOKEN = key;
  process.env.INBOUND_ADDRESS = "it@example.test";
  const { app, call, account } = await desk(t);
  const sender = await account();
  const message = [
    "Message-ID: <report@example.test>",
    "From: " + sender.email,
    "To: it@example.test",
    "Subject: Printer",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "",
    "<html><body><p>Paper &amp; <b>toner</b></p><p>Room 3</p></body></html>",
  ].join("\r\n");
  const posted = await app.inject({
    method: "POST",
    url: "/hooks/mail",
    payload: Buffer.from(message),
    headers: {
      authorization: "Bearer " + key,
      "content-type": "message/rfc822",
      "x-verified-sender": sender.email,
    },
  });
  assert.equal(posted.statusCode, 200);
  const ticket = await call(
    "GET",
    "tickets/" + posted.json().id,
    undefined,
    200,
    sender.sid,
  );
  assert.match(ticket.body, /^Paper & toner\s+Room 3$/);
});

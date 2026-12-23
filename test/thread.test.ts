import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
import { randomUUID } from "node:crypto";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import { dispatch } from "../server/mail.js";
test("new mail returns an acknowledgement, reply to the outgoing Message-ID threads, public staff text delivered, never notes", async (t) => {
  const sent: Buffer[] = [];
  const smtp = new SMTPServer({
    disabledCommands: ["AUTH", "STARTTLS"],
    authOptional: true,
    onData(s, _sess, done) {
      const parts: Buffer[] = [];
      s.on("data", (x) => parts.push(x));
      s.on("end", () => {
        sent.push(Buffer.concat(parts));
        done();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  t.after(() => smtp.close());
  const addr = smtp.server.address();
  assert(addr && typeof addr === "object");
  const key = randomUUID();
  Object.assign(process.env, {
    INBOUND_TOKEN: key,
    INBOUND_ADDRESS: "support@example.org",
    SMTP_FROM: "support@example.org",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(addr.port),
  });
  const { db, app, call, account } = await desk(t);
  const requester = await account();
  const post = async (ref = "") =>
    app.inject({
      method: "POST",
      url: "/hooks/mail",
      headers: {
        authorization: "Bearer " + key,
        "x-verified-sender": requester.email,
        "content-type": "message/rfc822",
      },
      payload: Buffer.from(
        "Message-ID: <" +
          randomUUID() +
          "@example.org>\r\nFrom: " +
          requester.email +
          "\r\nTo: support@example.org\r\nSubject: Screen\r\n" +
          (ref ? "In-Reply-To: " + ref + "\r\n" : "") +
          "\r\nHelp",
      ),
    });
  const first = await post();
  await dispatch(db);
  assert.equal(sent.length, 1);
  const ack = await simpleParser(sent[0]);
  assert.match(ack.subject!, /Screen/);
  const follow = await post(ack.messageId);
  assert.equal(follow.json().id, first.json().id);
  await call("POST", "tickets/1/messages", {
    internal: true,
    body: "Sensitive staff note",
  });
  await call("POST", "tickets/1/messages", { body: "Check cable" });
  await dispatch(db);
  assert.equal(sent.length, 2);
  const answer = await simpleParser(sent[1]);
  assert.match(answer.text!, /Check cable/);
  assert.doesNotMatch(answer.text!, /Sensitive/);
  assert.ok(answer.inReplyTo);
});

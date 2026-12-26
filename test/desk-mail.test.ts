import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";
import { mailRoutes } from "../server/inbound.js";
import { dispatch } from "../server/mail.js";
import { fail } from "../server/db.js";
import { desk } from "./desk.js";

test("scoped mail authenticates both addresses, preserves replies and bounces only within the selected desk", async (t) => {
  const sent: Buffer[] = [];
  const smtp = new SMTPServer({
    disabledCommands: ["AUTH", "STARTTLS"],
    authOptional: true,
    onData(stream, _session, done) {
      const parts: Buffer[] = [];
      stream.on("data", (x) => parts.push(x));
      stream.on("end", () => {
        sent.push(Buffer.concat(parts));
        done();
      });
    },
  });
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  t.after(() => smtp.close());
  const addr = smtp.server.address();
  assert(addr && typeof addr === "object");
  const token = crypto.randomUUID(),
    address = "repairs@example.org",
    other = "payroll@example.org";
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(addr.port),
    SMTP_FROM: "it@example.org",
    INBOUND_ADDRESS: "it@example.org",
    INBOUND_TOKEN: token,
    PUBLIC_URL: "https://support.example.org",
  });
  const main = await desk(t),
    fm = await desk(t),
    hr = await desk(t),
    support = await desk(t);
  const router = Fastify();
  const fmDesk = { id: 2, mail: address, prefix: "FM", template: "facilities" };
  const hrDesk = { id: 3, mail: other, prefix: "HR", template: "hr" };
  const supportDesk = {
    id: 5,
    mail: "customers@example.org",
    prefix: "CS",
    template: "support",
  };
  mailRoutes(router, main.db, async (id) => {
    if (id === 2) return { db: fm.db, mail: address };
    if (id === 3) return { db: hr.db, mail: other };
    if (id === 4) return { db: hr.db, mail: null };
    if (id === 5)
      return {
        db: support.db,
        mail: supportDesk.mail,
        template: supportDesk.template,
      };
    fail(404, "Unknown desk");
  });
  const host = await router.listen({ host: "127.0.0.1", port: 0 });
  t.after(() => router.close());
  const sender = "desk@example.test";
  const receive = async (
    id: number,
    to: string,
    verified: string | null,
    ref = "",
    from = sender,
    bearer: string = token,
  ) => {
    const lines = [
      "Message-ID: <" + (ref ? "reply" : "first") + "@example.org>",
      "From: " + from,
      "To: " + to,
      "Subject: Subject material",
    ];
    if (ref) lines.push("In-Reply-To: " + ref);
    return fetch(host + "/hooks/desks/" + id + "/mail", {
      method: "POST",
      headers: {
        authorization: "Bearer " + bearer,
        "content-type": "message/rfc822",
        "x-verified-sender": from,
        ...(verified === null ? {} : { "x-verified-recipient": verified }),
      },
      body: lines.concat("", "Confidential question").join("\r\n"),
    });
  };
  assert.equal(
    (await receive(2, address, address, "", sender, "bad")).status,
    401,
  );
  assert.equal(
    (await receive(1, "it@example.org", "it@example.org")).status,
    404,
  );
  assert.equal((await receive(4, address, address)).status, 404);
  assert.equal((await receive(99, address, address)).status, 404);
  assert.equal((await receive(2, address, null)).status, 403);
  assert.equal((await receive(2, address, other)).status, 403);
  assert.equal((await receive(2, other, address)).status, 400);
  assert.equal(
    (await receive(2, address, address, "", "stranger@example.test")).status,
    403,
  );
  assert.equal((await receive(2, address, address)).status, 200);
  assert.equal(
    (await (await receive(2, address, address)).json()).duplicate,
    true,
  );
  assert.equal((await receive(3, other, other)).status, 200);
  assert.equal((await main.db.query("select 1 from tickets")).rowCount, 0);
  await dispatch(fm.db, { ...fmDesk, mail: null });
  assert.equal(sent.length, 0);
  await dispatch(fm.db, fmDesk);
  await dispatch(hr.db, hrDesk);
  assert.equal(sent.length, 2);
  const ack = await simpleParser(sent[0]),
    privateAck = await simpleParser(sent[1]);
  assert.equal(ack.replyTo?.value[0].address, address);
  assert.equal(ack.from?.value[0].address, address);
  assert.match(ack.subject!, /#FM-1/);
  assert.match(ack.text!, /https:\/\/support.example.org\/\?desk=2#tickets\/1/);
  assert.ok(ack.messageId);
  assert.equal((await receive(2, address, address, ack.messageId)).status, 200);
  assert.equal((await receive(3, other, other, ack.messageId)).status, 409);
  assert.equal((await fm.db.query("select 1 from messages")).rowCount, 1);
  assert.equal((await hr.db.query("select 1 from messages")).rowCount, 0);
  assert.doesNotMatch(privateAck.subject!, /Subject material/);
  assert.match(privateAck.text!, /\?desk=3#tickets\/1/);
  await hr.db
    .query(`insert into messages(ticket_id,author_id,body,internal,filename,attachment)values(1,1,'Confidential answer',false,'payroll.csv','abc');
 insert into mail_queue(recipient,ticket_id,reason,reply_id)values(1,1,'Reply',1)`);
  await dispatch(hr.db, hrDesk);
  const privateReply = await simpleParser(sent[2]);
  assert.doesNotMatch(privateReply.text!, /Confidential|Subject material/);
  assert.equal(privateReply.attachments.length, 0);
  const bounce = async (id: number, verified: string) =>
    fetch(host + "/hooks/desks/" + id + "/mail/bounce", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        "x-verified-recipient": verified,
      },
      body: JSON.stringify({
        recipient: sender,
        messageId: ack.messageId,
        status: "5.4.4",
      }),
    });
  assert.equal((await bounce(2, other)).status, 403);
  assert.equal((await bounce(3, other)).status, 404);
  assert.equal((await bounce(2, address)).status, 200);
  assert.equal(
    (await fm.db.query("select 1 from mail_queue where bounced_at is not null"))
      .rowCount,
    1,
  );
  assert.equal(
    (await hr.db.query("select 1 from mail_queue where bounced_at is not null"))
      .rowCount,
    0,
  );

  const customer = "customer@example.org";
  await support.db.query(
    `insert into users(name,email,role,external_customer) values ('Customer',$1,'requester',true)`,
    [customer],
  );
  await support.db
    .query(`insert into tickets(subject,requester_id,assignee_id) values ('Gift order',2,1);
    insert into messages(ticket_id,author_id,body,internal,filename,attachment) values (1,1,'Private details',false,'invoice.csv','abc');
    insert into mail_queue(recipient,ticket_id,reason,reply_id) values(2,1,'Reply',1),(1,1,'Reply',1)`);
  process.env.PUBLIC_SUPPORT_DESKS = "5";
  await dispatch(support.db, supportDesk);
  assert.equal(sent.length, 5);
  const notices = await Promise.all(
    sent.slice(-2).map((buf) => simpleParser(buf)),
  );
  const external = notices.find((x) => x.text?.includes("/?support=5"));
  assert.ok(external?.messageId);
  assert.doesNotMatch(
    external.subject! + external.text!,
    /Gift order|Private details|#tickets/,
  );
  assert.equal(external.attachments.length, 0);
  const agent = notices.find((x) => x.text?.includes("/?desk=5#tickets/1"));
  assert.match(agent!.text!, /Private details/);
  assert.equal(agent!.attachments.length, 1);
  const incoming = (parent: string) =>
    receive(5, supportDesk.mail, supportDesk.mail, parent, customer);
  assert.equal((await incoming("")).status, 403);
  delete process.env.PUBLIC_SUPPORT_DESKS;
  assert.equal((await incoming(external.messageId)).status, 403);
  await support.db.query(
    "insert into mail_queue(recipient,ticket_id,reason) values(2,1,'Reply')",
  );
  await dispatch(support.db, supportDesk);
  assert.equal(sent.length, 5);
  process.env.PUBLIC_SUPPORT_DESKS = "5";
  assert.equal((await incoming(external.messageId)).status, 200);
  assert.equal((await support.db.query("select from tickets")).rowCount, 1);
  assert.equal(
    (await support.db.query("select from messages where author_id=2")).rowCount,
    1,
  );
});

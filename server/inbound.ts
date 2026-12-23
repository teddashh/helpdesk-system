import type { FastifyInstance } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { simpleParser } from "mailparser";
import type { Pool } from "pg";
import { z } from "zod";
import { transaction, fail } from "./db.js";
import { audit } from "./auth.js";
const key = z
  .string()
  .trim()
  .regex(/^<[^<>\s]{1,500}>$/);
export function mailRoutes(app: FastifyInstance, db: Pool) {
  const token = process.env.INBOUND_TOKEN;
  if (!token) return;
  if (token.length < 32)
    throw new Error("Set INBOUND_TOKEN to at least 32 characters");
  const address = z.email().toLowerCase().parse(process.env.INBOUND_ADDRESS);
  const expected = Buffer.from("Bearer " + token);
  app.addContentTypeParser(
    "message/rfc822",
    { parseAs: "buffer", bodyLimit: 10 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );
  app.post(
    "/hooks/mail",
    {
      bodyLimit: 10 * 1024 * 1024,
      onRequest: async (req) => {
        const value = Buffer.from(req.headers.authorization || "");
        if (
          value.length !== expected.length ||
          !timingSafeEqual(expected, value)
        )
          fail(401, "Unverified relay");
      },
    },
    async (req) => {
      const from = z
        .email()
        .toLowerCase()
        .parse(req.headers["x-verified-sender"]);
      if (!Buffer.isBuffer(req.body)) fail(415, "Expected message/rfc822");
      const mail = await simpleParser(req.body, {
        skipImageLinks: true,
        skipTextToHtml: true,
        maxHtmlLengthToParse: 500000,
      });
      const message = key.parse(mail.messageId);
      if (
        mail.from?.value.length !== 1 ||
        mail.from.value[0].address?.toLowerCase() !== from ||
        from === address
      )
        fail(403, "Sender mismatch");
      const to = [mail.to, mail.cc].flat().flatMap((x) => x?.value || []);
      if (!to.some((r) => r.address?.toLowerCase() === address))
        fail(400, "Incorrect destination");
      if (
        mail.headers.has("auto-submitted") &&
        mail.headers.get("auto-submitted") !== "no"
      )
        return { ignored: true };
      const refs = [mail.inReplyTo, mail.references]
        .flat()
        .filter((x): x is string => !!x)
        .slice(-50);
      const body = z
        .string()
        .max(40000)
        .parse(mail.text?.trim() ?? "");
      const files = mail.attachments;
      if (!body && !files.length) fail(400, "Empty message");
      if (files.length > 10 || files.some((a) => a.size > 5242880))
        fail(413, "Too many or oversized attachments");
      return transaction(db, async (tx) => {
        const {
          rows: [user],
        } = await tx.query(
          "select id,role from users where active and email=$1 for share",
          [from],
        );
        if (!user) fail(403, "Unknown sender");
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,1))", [
          message,
        ]);
        const duplicate = (
          await tx.query(
            "select sender,ticket_id from mail_ids where message_id=$1",
            [message],
          )
        ).rows[0];
        if (duplicate) {
          if (duplicate.sender !== user.id) fail(403, "Message ID collision");
          return { id: duplicate.ticket_id, duplicate: true };
        }
        const parents = (
          await tx.query(
            "select distinct ticket_id from mail_ids where message_id=any($1::text[])",
            [refs],
          )
        ).rows;
        if (parents.length > 1) fail(409, "Multiple ticket threads");
        let id = parents[0]?.ticket_id;
        const reply = !!id;
        if (reply) {
          const result = await tx.query(
            `update tickets set updated_at=now(),version=version+1,resolved_at=null,status='Open'
where id=$1 and merged_into is null and (requester_id=$2 or ($3::boolean and assignee_id=$2))`,
            [id, user.id, user.role !== "requester"],
          );
          if (!result.rowCount) fail(403, "Sender is not a participant");
        } else {
          const subject = z
            .string()
            .trim()
            .min(1)
            .max(240)
            .parse(mail.subject || files[0]?.filename);
          id = (
            await tx.query(
              "insert into tickets(requester_id,subject,body,category) values($1,$2,$3,'Email') returning id",
              [user.id, subject, body],
            )
          ).rows[0].id;
        }
        let firstReply: number | undefined;
        for (let i = 0; i < Math.max(reply ? 1 : 0, files.length); i++) {
          const file = files[i];
          const filename = file
            ? (file.filename || "attachment")
                .replace(/[\p{Cc}/\\]/gu, "_")
                .slice(0, 240)
            : null;
          const part = await tx.query(
            "insert into messages(ticket_id,author_id,body,internal,filename,attachment) values($1,$2,$3,false,$4,$5) returning id",
            [
              id,
              user.id,
              i === 0 && reply ? body : "",
              filename,
              file?.content,
            ],
          );
          if (reply && i === 0) firstReply = part.rows[0].id;
        }
        await tx.query(
          "insert into mail_ids(message_id,ticket_id,sender) values ($1,$2,$3)",
          [message, id, user.id],
        );
        await audit(
          tx,
          "ticket",
          id,
          user.id,
          reply ? "Email reply" : "Email intake",
        );
        if (!reply && process.env.SMTP_HOST)
          await tx.query(
            "insert into mail_queue(recipient,ticket_id,reason) values ($1,$2,'Request received')",
            [user.id, id],
          );
        if (process.env.SMTP_HOST)
          await tx.query(
            "insert into mail_queue(recipient,ticket_id,reason,reply_id) select id,$1,$2,$4 from users where id<>$3 and active and id in(select unnest(array[requester_id,assignee_id]) from tickets where id=$1)",
            [id, reply ? "New reply" : "New ticket", user.id, firstReply],
          );
        return { id };
      });
    },
  );
}

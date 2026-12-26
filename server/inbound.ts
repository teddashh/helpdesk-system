import { publicSupport } from "./external.js";
import { addMessage } from "./attachments.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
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
type Destination = { db: Pool; mail: string | null; template?: string };
export function mailRoutes(
  app: FastifyInstance,
  root: Pool,
  resolve?: (id: number) => Promise<Destination>,
) {
  const token = process.env.INBOUND_TOKEN;
  if (!token) return;
  if (token.length < 32)
    throw new Error("Set INBOUND_TOKEN to at least 32 characters");
  const address = process.env.INBOUND_ADDRESS
    ? z.email().toLowerCase().parse(process.env.INBOUND_ADDRESS)
    : null;
  if (!address && !resolve) throw Error("Set INBOUND_ADDRESS");
  const expected = Buffer.from("Bearer " + token);
  app.addContentTypeParser(
    "message/rfc822",
    { parseAs: "buffer", bodyLimit: 10 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );
  const verified = async (req: FastifyRequest) => {
    const value = Buffer.from(req.headers.authorization || "");
    if (value.length !== expected.length || !timingSafeEqual(expected, value))
      fail(401, "Unverified relay");
  };
  // The envelope recipient is authenticated by the relay. A visible MIME
  // address alone must never select a workspace, even on a reply.
  const destination = async (req: FastifyRequest) => {
    const { desk } = req.params as { desk?: string };
    const verifiedRecipient = req.headers["x-verified-recipient"];
    if (desk === undefined) {
      if (!address) fail(404, "Unknown mailbox");
      if (
        verifiedRecipient !== undefined &&
        (typeof verifiedRecipient !== "string" ||
          verifiedRecipient.toLowerCase() !== address)
      )
        fail(403, "Mailbox mismatch");
      return { db: root, address, allowCustomerReplies: false };
    }
    if (
      !resolve ||
      !/^[1-9]\d{0,9}$/.test(desk) ||
      Number(desk) < 2 ||
      Number(desk) > 2147483647
    )
      fail(404, "Unknown mailbox");
    const target = await resolve(Number(desk));
    if (!target.mail) fail(404, "Unknown mailbox");
    if (
      typeof verifiedRecipient !== "string" ||
      verifiedRecipient.toLowerCase() !== target.mail.toLowerCase()
    )
      fail(403, "Mailbox mismatch");
    return {
      db: target.db,
      address: target.mail.toLowerCase(),
      allowCustomerReplies:
        target.template === "support" && publicSupport(Number(desk)),
    };
  };
  // A permanent delivery failure comes from the relay's verified report.
  const bounce = async (req: FastifyRequest) => {
    const { db } = await destination(req);
    const { messageId, recipient, status } = z
      .strictObject({
        messageId: z
          .string()
          .regex(/^<[a-f0-9-]{36}@relay\.invalid>$/)
          .refine((s) => z.uuid().safeParse(s.slice(1, 37)).success),
        recipient: z.email().toLowerCase(),
        status: z.string().regex(/^5\.\d{1,3}\.\d{1,3}$/),
      })
      .parse(req.body);
    const result = await db.query(
      `update mail_queue set bounce_status=coalesce(bounce_status,$3),bounced_at=coalesce(bounced_at,now())
      where delivery_id=$1 and accepted_recipient=$2 and sent_at is not null`,
      [messageId.slice(1, 37), recipient, status],
    );
    if (!result.rowCount) fail(404, "Unrecognized delivery");
    return { ok: true };
  };
  const receive = async (req: FastifyRequest) => {
    const { db, address, allowCustomerReplies } = await destination(req);
    // Ignore the sender-controlled Date header. The relay timestamps receipt.
    const timestamp = z.iso
      .datetime({ offset: true })
      .optional()
      .parse(req.headers["x-verified-received-at"]);
    const receivedMs = timestamp ? Date.parse(timestamp) : Date.now();
    if (!Number.isFinite(receivedMs) || receivedMs > Date.now() + 300000)
      fail(400, "Invalid receipt time");
    const received = new Date(Math.min(receivedMs, Date.now()));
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
        "select id,role,external_customer from users where active and email=$1 for share",
        [from],
      );
      if (!user || (user.external_customer && !allowCustomerReplies))
        fail(403, "Unknown sender");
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
          "select message_id,ticket_id from mail_ids where message_id=any($1::text[])",
          [refs],
        )
      ).rows;
      if (new Set(parents.map((p) => p.ticket_id)).size > 1)
        fail(409, "Multiple ticket threads");
      if (
        refs.some(
          (ref) =>
            ref.endsWith("@relay.invalid>") &&
            !parents.some((p) => p.message_id === ref),
        )
      )
        fail(409, "Unknown delivery in this mailbox");
      let id = parents[0]?.ticket_id;
      const reply = !!id;
      if (!reply && user.external_customer)
        fail(403, "Open a request from the customer portal first");
      if (reply) {
        const result = await tx.query(
          `update tickets set updated_at=now(),version=version+1,resolved_at=null,status='Open'
where id=$1 and merged_into is null and (requester_id=$2 or ($3::boolean and assignee_id=$2))`,
          [id, user.id, user.role !== "requester" && !user.external_customer],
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
            "insert into tickets(requester_id,subject,body,category,created_at) values($1,$2,$3,'Email',$4) returning id",
            [user.id, subject, body, received],
          )
        ).rows[0].id;
      }
      const entry =
        reply || files.length
          ? await addMessage(
              tx,
              id,
              user.id,
              reply ? body : "",
              false,
              files.map((file) => ({
                filename: (file.filename || "attachment")
                  .replace(/[\p{Cc}/\\]/gu, "_")
                  .slice(0, 240),
                content: file.content,
              })),
              received,
            )
          : undefined;
      await tx.query(
        "insert into mail_ids(message_id,ticket_id,sender,received_at) values ($1,$2,$3,$4)",
        [message, id, user.id, received],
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
          [id, reply ? "New reply" : "New ticket", user.id, entry?.id],
        );
      return { id };
    });
  };
  const register = (path: string) => {
    app.post(
      path + "/bounce",
      { bodyLimit: 4096, onRequest: verified },
      bounce,
    );
    app.post(
      path,
      { bodyLimit: 10 * 1024 * 1024, onRequest: verified },
      receive,
    );
  };
  if (address) register("/hooks/mail");
  if (resolve) register("/hooks/desks/:desk/mail");
}

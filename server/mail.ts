import { publicSupport } from "./external.js";
import type { Pool } from "pg";
import { createTransport } from "nodemailer";
import { transaction } from "./db.js";
type MailDesk = {
  id: number;
  mail: string | null;
  prefix: string;
  template?: string;
};
export function mailTransport() {
  const env = process.env;
  if (!env.SMTP_HOST) throw Error("Configure SMTP_HOST");
  const local = ["127.0.0.1", "localhost", "::1"].includes(env.SMTP_HOST);
  return createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    secure: env.SMTP_PORT === "465",
    requireTLS: !local,
    auth: env.SMTP_USER
      ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
}
export async function dispatch(db: Pool, desk?: MailDesk) {
  const env = process.env;
  const scoped = desk && desk.id !== 1 ? desk : undefined;
  // An unconfigured workspace must not inherit another team's reply mailbox.
  if (!env.SMTP_HOST || (scoped && !scoped.mail)) return;
  const privateDesk =
    scoped &&
    ["hr", "legal", "security", "finance"].includes(scoped.template ?? "");
  const address = scoped?.mail || env.INBOUND_ADDRESS;
  const staffPath = (scoped ? "/?desk=" + scoped.id : "/") + "#tickets/";
  const transport = mailTransport();
  try {
    for (let i = 0; i < 20; i++) {
      const done = await transaction(db, async (tx) => {
        const {
          rows: [job],
        } = await tx.query(
          `select m.*,u.email,u.active,u.role,u.external_customer,t.requester_id,t.assignee_id,t.merged_into,r.id as public_reply,
 case when not ($1 or u.external_customer) then t.subject end as subject,
 case when not ($1 or u.external_customer) then r.body end as body,
 case when not ($1 or u.external_customer) then r.filename end as filename,
 case when not ($1 or u.external_customer) then r.attachment end as attachment,
 (select message_id from mail_ids where sender=m.recipient and ticket_id=m.ticket_id order by received_at desc limit 1) parent
 from mail_queue m join users u on u.id=m.recipient join tickets t on t.id=m.ticket_id
 left join messages r on r.id=m.reply_id and r.ticket_id=t.id and not r.internal where m.next_try<=now() and m.attempts<8 and m.sent_at is null and m.cancelled_at is null order by m.next_try limit 1 for update of m skip locked for share of u,t skip locked`,
          [!!privateDesk],
        );
        if (!job) return true;
        const privateNotice = privateDesk || job.external_customer;
        const ticketPath = job.external_customer
          ? "/?support=" + scoped?.id
          : staffPath + job.ticket_id;
        const subject =
          job.reason +
          " #" +
          (scoped ? scoped.prefix + "-" : "") +
          job.ticket_id +
          (privateNotice ? "" : " · " + job.subject.replace(/[\r\n]/g, " "));
        const cancelled = !job.active
          ? "inactive"
          : job.merged_into
            ? "merged"
            : job.external_customer &&
                (scoped?.template !== "support" ||
                  !publicSupport(scoped.id) ||
                  job.recipient !== job.requester_id)
              ? "customer portal unavailable"
              : job.reply_id && !job.public_reply
                ? "unavailable"
                : job.recipient !== job.requester_id &&
                    (job.recipient !== job.assignee_id ||
                      job.role === "requester")
                  ? "reassigned"
                  : null;
        if (cancelled) {
          await tx.query(
            "update mail_queue set cancelled_at=now(),cancelled_reason=$2,next_try='infinity' where id=$1",
            [job.id, cancelled],
          );
          return false;
        }
        const messageId = "<" + job.delivery_id + "@relay.invalid>";
        const attachments =
          !privateNotice && job.filename
            ? [
                { filename: job.filename, content: job.attachment },
                ...(
                  await tx.query<{ filename: string; content: Buffer }>(
                    "select filename,attachment as content from message_files where message_id=$1 order by position",
                    [job.reply_id],
                  )
                ).rows,
              ]
            : [];
        try {
          await transport.sendMail({
            from: scoped?.mail || env.SMTP_FROM,
            messageId,
            inReplyTo: job.parent || undefined,
            references: job.parent || undefined,
            headers: {
              "Auto-Submitted": "auto-generated",
              "X-Auto-Response-Suppress": "All",
            },
            attachments,
            replyTo: address || undefined,
            to: job.email,
            subject,
            text:
              subject +
              (!privateNotice && job.body ? "\n\n" + job.body : "") +
              (env.PUBLIC_URL
                ? "\n" + env.PUBLIC_URL.replace(/\/$/, "") + ticketPath
                : ""),
          });
        } catch {
          await tx.query(
            "update mail_queue set attempts=attempts+1,next_try=now()+interval '30 seconds'*power(2,attempts) where id=$1",
            [job.id],
          );
          return false;
        }
        await tx.query(
          "insert into mail_ids(message_id,ticket_id) values ($1,$2) on conflict do nothing",
          [messageId, job.ticket_id],
        );
        await tx.query(
          "update mail_queue set sent_at=now(),accepted_recipient=lower($2) where id=$1",
          [job.id, job.email],
        );
        return false;
      });
      if (done) break;
    }
  } finally {
    transport.close();
  }
}

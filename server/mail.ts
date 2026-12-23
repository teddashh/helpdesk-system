import type { Pool } from "pg";
import { createTransport } from "nodemailer";
import { transaction } from "./db.js";
export async function dispatch(db: Pool) {
  const env = process.env;
  if (!env.SMTP_HOST) return;
  const local = ["127.0.0.1", "localhost", "::1"].includes(env.SMTP_HOST);
  const transport = createTransport({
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
  try {
    for (let i = 0; i < 20; i++) {
      const done = await transaction(db, async (tx) => {
        const {
          rows: [job],
        } = await tx.query(
          `select m.*,u.email,u.active from mail_queue m join users u on u.id=m.recipient where m.next_try<=now() and m.attempts<8 and m.sent_at is null order by m.next_try limit 1 for update of m skip locked`,
        );
        if (!job) return true;
        const subject = job.reason + " #" + job.ticket_id;
        const messageId = "<" + job.delivery_id + "@relay.invalid>";
        try {
          if (job.active)
            await transport.sendMail({
              from: env.SMTP_FROM,
              messageId,
              replyTo: env.INBOUND_ADDRESS || undefined,
              to: job.email,
              subject,
              text:
                subject +
                (env.PUBLIC_URL
                  ? "\n" + env.PUBLIC_URL + "/#tickets/" + job.ticket_id
                  : ""),
            });
        } catch {
          await tx.query(
            "update mail_queue set attempts=attempts+1,next_try=now()+interval '30 seconds'*power(2,attempts) where id=$1",
            [job.id],
          );
          return false;
        }
        if (job.active)
          await tx.query(
            "insert into mail_ids(message_id,ticket_id) values ($1,$2) on conflict do nothing",
            [messageId, job.ticket_id],
          );
        await tx.query("update mail_queue set sent_at=now() where id=$1", [
          job.id,
        ]);
        return false;
      });
      if (done) break;
    }
  } finally {
    transport.close();
  }
}

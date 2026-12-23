import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { transaction, fail } from "./db.js";
import { admin, audit } from "./auth.js";
const action = z.strictObject({
  name: z.enum(["SharePoint", "Intune", "Directory", "Mailbox"]),
  action: z.enum(["run", "pause", "resume"]),
});
export function controlRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/admin/sync", async (req) => {
    admin(req);
    return {
      inbound: !!process.env.INBOUND_TOKEN,
      smtp: !!process.env.SMTP_HOST,
      mailIssues: (
        await db.query(
          "select id,received_at,sender,state,reason,attempts from mailbox_jobs where state in ('failed','rejected') or (state='waiting' and attempts>0) order by received_at desc limit 50",
        )
      ).rows,
      controls: (
        await db.query(`select i.name,i.state,i.updated_at,coalesce(c.paused,false) paused,coalesce(c.requested_at>c.processed_at,c.requested_at is not null) pending
 from integrations i left join integration_controls c using(name) where i.name in ('Directory','SharePoint','Intune','Mailbox') order by i.name`)
      ).rows,
      runs: (
        await db.query(
          "select * from integration_runs order by id desc limit 50",
        )
      ).rows,
      failed: (
        await db.query(
          "select id,ticket_id,reason,attempts from mail_queue where sent_at is null and attempts>=8 order by id desc limit 50",
        )
      ).rows,
    };
  });
  app.post("/api/admin/sync", async (req) => {
    admin(req);
    const c = action.parse(req.body);
    return transaction(db, async (tx) => {
      const record = (
        await tx.query(
          "select state from integrations where name=$1 for update",
          [c.name],
        )
      ).rows[0];
      if (!record || record.state === "disabled")
        fail(409, "Connector disabled or unavailable");
      const result = await tx.query(
        c.action === "run"
          ? "insert into integration_controls(name,requested_at) values ($1,clock_timestamp()) on conflict(name) do update set requested_at=clock_timestamp() where not integration_controls.paused"
          : "insert into integration_controls(name,paused) values ($1,$2) on conflict(name) do update set paused=$2",
        c.action === "run" ? [c.name] : [c.name, c.action === "pause"],
      );
      if (!result.rowCount) fail(409, "Resume before requesting a run");
      await audit(tx, "sync", 0, req.user.id, c.action, c);
      return c;
    });
  });
  app.post("/api/admin/mailbox/retry", async (req) => {
    admin(req);
    const { id } = z
      .strictObject({ id: z.number().int().positive() })
      .parse(req.body);
    return transaction(db, async (tx) => {
      const r = await tx.query(
        "update mailbox_jobs set attempts=0,next_try=now(),state='waiting' where id=$1 and state in ('failed','waiting') and attempts>0",
        [id],
      );
      if (!r.rowCount) fail(409, "Mail cannot be retried");
      await audit(tx, "mail", id, req.user.id, "Retry inbound message");
      return { id };
    });
  });
  app.post("/api/admin/retry", async (req) => {
    admin(req);
    const { id } = z
      .strictObject({ id: z.number().int().positive().max(2147483647) })
      .parse(req.body);
    return transaction(db, async (tx) => {
      if (
        !(
          await tx.query(
            "update mail_queue set attempts=0,next_try=now() where id=$1 and sent_at is null and attempts>=8",
            [id],
          )
        ).rowCount
      )
        fail(409, "Refresh mail status");
      await audit(tx, "mail", id, req.user.id, "Requeued");
      return { id };
    });
  });
}

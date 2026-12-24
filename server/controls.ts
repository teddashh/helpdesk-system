import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { transaction, fail } from "./db.js";
import { admin, audit } from "./auth.js";
const action = z.strictObject({
  name: z.enum(["SharePoint", "Intune", "Directory", "Mailbox"]),
  action: z.enum(["run", "pause", "resume"]),
});
export function controlRoutes(
  app: FastifyInstance,
  db: Pool,
  services: { sso: boolean; teams: boolean },
) {
  app.get("/api/admin/readiness", async (req) => {
    admin(req);
    const { rows } = await db.query(`select
     (select updated_at>clock_timestamp()-interval '5 minutes' from integrations where name='Bridge') bridge,
     count(*) filter(where source_table='assets')::int hardware,
     count(*) filter(where source_table='licenses')::int licenses,
     count(*) filter(where source_table='users')::int people
     from snipe_map where source_table in ('assets','licenses','users')`);
    const { bridge, ...mapped } = rows[0];
    return {
      ...services,
      bridge,
      mapped,
      model: Boolean(process.env.AI_BASE_URL),
    };
  });
  const reviews = "/api/admin/requester-reviews";
  app.get(reviews, async (req) => {
    admin(req);
    const { page } = z
      .strictObject({
        page: z.coerce.number().int().min(1).max(10000000).default(1),
      })
      .parse(req.query);
    const { rows } = await db.query(
      `select r.id,scope,item_id,field,lookup_id,r.email,reason,r.version,r.updated_at,
       (u.active and lower(u.email)=r.email) as valid,count(*) over()::integer as total
       from support_identity_reviews r left join users u on u.id=r.user_id
       order by (r.email is not null),r.id limit 10 offset $1`,
      [(page - 1) * 10],
    );
    return { rows, total: rows[0]?.total ?? 0 };
  });
  app.put(reviews + "/:id", async (req) => {
    admin(req);
    const { id } = z
      .strictObject({ id: z.coerce.number().int().positive().max(2147483647) })
      .parse(req.params);
    const { version, email, reason } = z
      .strictObject({
        version: z.number().int().positive(),
        email: z.email().toLowerCase().nullable(),
        reason: z.string().trim().min(1).max(500),
      })
      .parse(req.body);
    return transaction(db, async (tx) => {
      const row = (
        await tx.query(
          "select * from support_identity_reviews where id=$1 and version=$2 for update",
          [id, version],
        )
      ).rows[0];
      if (!row || !!row.email === !!email)
        fail(409, "Review changed. Reload before confirming.");
      const match = email
        ? (
            await tx.query(
              "select id from users where active and lower(email)=$1 for share",
              [email],
            )
          ).rows
        : [];
      if (email && match.length !== 1)
        fail(409, "Confirm one active account email.");
      const user = match[0]?.id ?? null;
      await tx.query(
        "update support_identity_reviews set user_id=$2,email=$3,reason=$4,version=version+1,updated_at=now() where id=$1",
        [id, user, email, reason],
      );
      await audit(
        tx,
        "sync",
        id,
        req.user.id,
        email ? "Confirm requester" : "Revoke requester",
        {
          item: row.item_id,
          lookup: row.lookup_id,
          scope: row.scope,
          field: row.field,
          previous: row.user_id,
          user,
          reason,
        },
      );
      return { id };
    });
  });
  app.get("/api/admin/sync", async (req) => {
    admin(req);
    const page = z.coerce.number().int().positive().max(10000000).default(1);
    const { size, incoming, outgoing, reports } = z
      .strictObject({
        size: z.coerce.number().int().min(1).max(50).default(50),
        incoming: page,
        outgoing: page,
        reports: page,
      })
      .parse(req.query);
    const issues =
      "from mailbox_jobs where state in ('failed','rejected') or (state='waiting' and attempts>0)";
    const failures = "from mail_queue where sent_at is null and attempts>=8";
    return {
      totals: (
        await db.query(
          `select (select count(*)::int ${issues}) incoming,(select count(*)::int ${failures}) outgoing,(select count(*)::int from integration_runs) reports`,
        )
      ).rows[0],
      inbound: !!process.env.INBOUND_TOKEN,
      smtp: !!process.env.SMTP_HOST,
      mailIssues: (
        await db.query(
          `select id,received_at,sender,state,reason,attempts ${issues} order by received_at desc,id desc limit $1 offset $2`,
          [size, (incoming - 1) * size],
        )
      ).rows,
      controls: (
        await db.query(`select i.name,i.state,i.updated_at,coalesce(c.paused,false) paused,coalesce(c.requested_at>c.processed_at,c.requested_at is not null) pending
 from integrations i left join integration_controls c using(name) where i.name in ('Directory','SharePoint','Intune','Mailbox') order by i.name`)
      ).rows,
      runs: (
        await db.query(
          "select * from integration_runs order by id desc limit $1 offset $2",
          [size, (reports - 1) * size],
        )
      ).rows,
      failed: (
        await db.query(
          `select id,ticket_id,reason,attempts ${failures} order by id desc limit $1 offset $2`,
          [size, (outgoing - 1) * size],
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

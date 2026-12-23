import type { Pool } from "pg";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { staff, audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";
const id = z.number().int().positive().max(2147483647);
const change = z
  .strictObject({
    items: z
      .array(z.strictObject({ id, version: id }))
      .min(1)
      .max(100),
    assign: z.boolean(),
    group_id: id.optional(),
    priority: z.enum(["Low", "Normal", "High", "Urgent"]).optional(),
  })
  .refine(
    (c) =>
      (c.priority || c.assign || c.group_id) &&
      !(c.assign && c.group_id) &&
      new Set(c.items.map((i) => i.id)).size === c.items.length,
    "Select distinct tickets and an action",
  );
export function triageRoutes(app: FastifyInstance, db: Pool) {
  app.post("/api/tickets/read", async (req) => {
    staff(req);
    const { items, read } = z
      .strictObject({
        items: z
          .array(z.strictObject({ id, activity: id }))
          .min(1)
          .max(100),
        read: z.boolean(),
      })
      .parse(req.body);
    return transaction(db, async (tx) => {
      const ids = items.map((i) => i.id);
      const rows = await tx.query(
        "select id,activity from tickets where id=any($1::int[]) and assignee_id=$2 order by id for update",
        [ids, req.user.id],
      );
      const versions = new Map(rows.rows.map((r) => [r.id, r.activity]));
      if (
        rows.rowCount !== items.length ||
        items.some((i) => versions.get(i.id) !== i.activity)
      )
        fail(409, "Assignment or activity changed. Refresh your selection.");
      if (read)
        await tx.query(
          "insert into ticket_reads(ticket_id,user_id,activity) select id,$2,activity from tickets where id=any($1::int[]) on conflict(ticket_id,user_id) do update set activity=excluded.activity",
          [ids, req.user.id],
        );
      else
        await tx.query(
          "delete from ticket_reads where ticket_id=any($1::int[]) and user_id=$2",
          [ids, req.user.id],
        );
      return { updated: items.length };
    });
  });
  app.post("/api/tickets/grid", async (req) => {
    staff(req);
    const { rows } = z
      .strictObject({
        rows: z
          .array(
            z.strictObject({
              id,
              version: id,
              category: z.string().trim().min(1).max(120),
              priority: z.enum(["Low", "Normal", "High", "Urgent"]),
            }),
          )
          .min(1)
          .max(100),
      })
      .parse(req.body);
    return transaction(db, async (tx) => {
      for (const row of rows.sort((a, b) => a.id - b.id)) {
        const saved = await tx.query(
          "update tickets set category=$3,priority=$4,version=version+1,updated_at=now() where id=$1 and version=$2 and merged_into is null returning id",
          [row.id, row.version, row.category, row.priority],
        );
        if (!saved.rowCount)
          fail(409, "Tickets changed. Refresh before editing.");
        await audit(tx, "ticket", row.id, req.user.id, "Grid edit", row);
        if (process.env.SMTP_HOST)
          await tx.query(
            "insert into mail_queue(recipient,ticket_id,reason) select requester_id,id,'Ticket updated' from tickets where id=$1 and requester_id<>$2",
            [row.id, req.user.id],
          );
      }
      return { updated: rows.length };
    });
  });
  app.post("/api/triage", async (req) => {
    staff(req);
    const { items, assign, priority, group_id } = change.parse(req.body);
    return transaction(db, async (tx) => {
      const ids = items.map((i) => i.id);
      const locked = await tx.query(
        "select id,version from tickets where id=any($1::int[]) and merged_into is null order by id for update",
        [ids],
      );
      const current = new Map(locked.rows.map((r) => [r.id, r.version]));
      if (items.some((r) => current.get(r.id) !== r.version))
        fail(409, "Selection changed. Clear and reselect.");
      await tx.query(
        "update tickets set group_id=coalesce($5,group_id),assignee_id=case when $2 then $3 when $5::int is not null then null else assignee_id end,priority=coalesce($4,priority),version=version+1, updated_at=now() where id=any($1::int[])",
        [ids, assign, req.user.id, priority, group_id],
      );
      for (const { id } of items)
        await audit(tx, "ticket", id, req.user.id, "Triage", {
          assign,
          group_id,
          priority,
        });
      if (process.env.SMTP_HOST)
        await tx.query(
          "insert into mail_queue(recipient,ticket_id,reason) select requester_id,id,'Ticket updated' from tickets where id=any($1::int[]) and requester_id<>$2",
          [ids, req.user.id],
        );
      return { updated: items.length };
    });
  });
  app.get("/api/tickets/:id/context", async (req) => {
    staff(req);
    const ticket = idParam(req);
    const requester = (
      await db.query(
        "select u.id,u.email,d.path department,l.path location from tickets t join users u on u.id=t.requester_id left join organization_members m on m.user_id=u.id left join organization_tree d on d.id=m.department_id left join organization_tree l on l.id=m.location_id where t.id=$1",
        [ticket],
      )
    ).rows[0];
    if (!requester) fail(404, "Ticket not found");
    const [recent, equipment] = await Promise.all([
      db.query(
        "select id,subject,status from tickets where requester_id=$1 and id<>$2 order by updated_at desc,id desc limit 5",
        [requester.id, ticket],
      ),
      db.query(
        "select tag,id,name from assets where kind='Hardware' and (assigned_to=$1 or id in (select asset_id from allocations where user_id=$1)) order by tag limit 10",
        [requester.id],
      ),
    ]);
    return { ...requester, recent: recent.rows, equipment: equipment.rows };
  });
}

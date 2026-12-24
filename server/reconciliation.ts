import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { staff, audit, idParam } from "./auth.js";
import { fail, transaction } from "./db.js";
import { createTicket } from "./tickets.js";
const id = z.number().int().positive().max(2147483647);
const filters = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000000).default(1),
  state: z.enum(["open", "mine", "resolved"]).default("open"),
  q: z.string().trim().max(200).default(""),
});
const change = z.strictObject({
  version: id,
  assignee_id: id.nullable(),
  reason: z.string().trim().min(1).max(2000),
  ticket_id: id.optional(),
  create: z.boolean().default(false),
});
export function conflictRoutes(app: FastifyInstance, db: Pool) {
  const path = "/api/assets/conflicts";
  app.get(path, async (req) => {
    staff(req);
    const { page, q, state } = filters.parse(req.query);
    return (
      await db.query(
        `with found as materialized (
 select c.*,u.name owner from intune_conflicts c left join users u on u.id=c.assignee_id
 where (c.resolved_at is not null)=($1='resolved') and ($1<>'mine' or c.assignee_id=$2)
 and strpos(lower(concat_ws(' ',tenant,device_id,kind,detail,u.name,reason)),lower($3))>0)
 select count(*)::int total,coalesce((select json_agg(x) from (select * from found order by last_seen desc,id desc limit 25 offset $4)x),'[]') items from found`,
        [state, req.user.id, q, (page - 1) * 25],
      )
    ).rows[0];
  });
  app.get(path + "/:id", async (req) => {
    staff(req);
    return (
      await db.query(
        `select u.name,h.created_at,h.data->>'reason' reason,h.data->>'ticket' ticket
 from history h join users u on u.id=h.actor where entity='device_review' and entity_id=$1 order by h.id desc limit 50`,
        [idParam(req)],
      )
    ).rows;
  });
  app.put(path + "/:id", async (req) => {
    staff(req);
    const key = idParam(req);
    const { version, reason, assignee_id, ticket_id, create } = change.parse(
      req.body,
    );
    return transaction(db, async (tx) => {
      const row = (
        await tx.query(
          "select ticket_id from intune_conflicts where id=$1 and version=$2 and resolved_at is null for update",
          [key, version],
        )
      ).rows[0];
      if (!row) fail(409, "Review changed or verification completed");
      if (
        assignee_id &&
        !(
          await tx.query(
            "select 1 from users where id=$1 and active and role<>'requester' for share",
            [assignee_id],
          )
        ).rowCount
      )
        fail(400, "Choose active staff");
      if (create && (ticket_id || row.ticket_id))
        fail(409, "A ticket is already linked");
      if (
        ticket_id &&
        !(
          await tx.query(
            "select 1 from tickets where id=$1 and merged_into is null for share",
            [ticket_id],
          )
        ).rowCount
      )
        fail(400, "Choose an existing ticket");
      const ticket = create
        ? await createTicket(tx, req.user.id, {
            subject: "Device review #" + key,
            body: "Check the device discrepancy in Inventory reports. Verify against the next complete scan.",
            category: "Asset review",
            assignee_id,
          })
        : (ticket_id ?? row.ticket_id);
      await tx.query(
        "update intune_conflicts set assignee_id=$1,reason=$2,ticket_id=$3,version=version+1 where id=$4",
        [assignee_id, reason, ticket, key],
      );
      await audit(tx, "device_review", key, req.user.id, "Review", {
        assignee_id,
        reason,
        ticket,
      });
      return { ticket, version: version + 1 };
    });
  });
}

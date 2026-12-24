import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { admin, audit } from "./auth.js";
import { transaction } from "./db.js";

export async function renewals(db: Pool) {
  return transaction(db, async (tx) => {
    const owner = (
      await tx.query(`select u.id from renewal_policy p join users u on u.id=p.owner
 where p.enabled and u.active and u.role='admin' for update of p`)
    ).rows[0]?.id;
    if (!owner) return { processed: 0 };
    const due =
      await tx.query(`select a.id,a.tag,license_deadline(a.details)::text deadline,
 license_deadline(a.details)-current_date days,r.ticket_id from assets a
 left join license_renewals r on r.asset_id=a.id and r.deadline=license_deadline(a.details)
 where a.kind='License' and a.status not in ('Retired','Pending') and not a.legal_hold
 and license_deadline(a.details) between current_date and current_date+30
 and (r.ticket_id is null or (not r.urgent and license_deadline(a.details)<=current_date+7))
 order by deadline,a.id limit 50 for update of a skip locked`);
    for (const row of due.rows) {
      const urgent = row.days <= 7;
      const body =
        "License " +
        row.tag +
        " · " +
        row.deadline +
        " · " +
        row.days +
        " day(s) remaining";
      let ticket = row.ticket_id;
      if (!ticket) {
        ticket = (
          await tx.query(
            `insert into tickets(subject,body,category,priority,requester_id,assignee_id,asset_id) values($1,$2,'License renewal',$3,$4,$4,$5) returning id`,
            [
              "Renew " + row.tag,
              body,
              urgent ? "High" : "Normal",
              owner,
              row.id,
            ],
          )
        ).rows[0].id;
        await tx.query(
          "insert into license_renewals(asset_id,deadline,ticket_id,urgent) values($1,$2,$3,$4)",
          [row.id, row.deadline, ticket, urgent],
        );
      } else {
        await tx.query(
          "update license_renewals set urgent=true where ticket_id=$1",
          [ticket],
        );
        const changed = await tx.query(
          "update tickets set priority=case when priority='Urgent' then priority else 'High' end,version=version+1,updated_at=now() where id=$1 and status in ('Pending','Open') and merged_into is null",
          [ticket],
        );
        if (!changed.rowCount) continue;
        await tx.query(
          "insert into messages(ticket_id,author_id,body,internal) values($1,$2,$3,true)",
          [ticket, owner, body],
        );
      }
      await audit(tx, "ticket", ticket, owner, "License renewal reminder", {
        asset: row.id,
        deadline: row.deadline,
        urgent,
      });
    }
    return { processed: due.rows.length };
  });
}
export function renewalRoutes(app: FastifyInstance, db: Pool) {
  const path = "/api/assets/renewals";
  app.get(path, async (req) => {
    admin(req);
    return (
      await db.query(
        `select p.enabled,u.name as owner,coalesce(u.active and u.role='admin',false) as eligible,(select count(*)::int from license_renewals) as cases from renewal_policy p left join users u on u.id=p.owner`,
      )
    ).rows[0];
  });
  app.put(path, async (req) => {
    admin(req);
    const { enabled } = z
      .strictObject({ enabled: z.boolean() })
      .parse(req.body);
    await transaction(db, async (tx) => {
      await tx.query("update renewal_policy set enabled=$1,owner=$2", [
        enabled,
        enabled ? req.user.id : null,
      ]);
      await audit(tx, "asset", 0, req.user.id, "Configure license reminders", {
        enabled,
      });
    });
    return { enabled };
  });
  app.post(path, async (req) => {
    admin(req);
    return renewals(db);
  });
}

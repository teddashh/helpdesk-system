import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { access } from "./portal.js";
import { staff, audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";

const filters = z.strictObject({
  days: z.coerce.number().int().min(1).max(365).default(30),
  priority: z.enum(["Low", "Normal", "High", "Urgent"]).optional(),
  agent: z.coerce.number().int().min(0).max(2147483647).optional(),
});
const id = z.number().int().positive().max(2147483647);
const incident = z.strictObject({
  asset_id: id,
  revision: z.number().int().nonnegative(),
  failure: z.boolean().nullable(),
});
const today = "(now() at time zone 'UTC')::date";
const filterSql = `(t.imported_at is null or t.source_created_at is not null) and t.created_at>=((${today}-($1::integer-1))::timestamp at time zone 'UTC')
 and t.created_at<=now() and ($2::text is null or t.priority=$2)
 and ($3::int is null or coalesce(t.assignee_id,0)=$3)`;
const measures = `count(*)::int total,count(*) filter(where solved)::int solved,
 count(*) filter(where late)::int breached,
 count(*) filter(where late or (solved and late is not null))::int assessed,
 count(*) filter(where reply_ok)::int first_met,count(reply_ok)::int first_assessed,
 count(*) filter(where not solved and paused)::int paused,
 round(avg(hours)::numeric,1)::float AS hours,
 count(*) filter(where failure)::int failures, count(score)::int ratings, round(avg(score),2)::float average`;
const summarySql = `with cohort as materialized (
 select t.id,t.assignee_id,t.asset_id,(t.created_at at time zone 'UTC')::date AS day,
 t.status in ('Resolved','Closed') solved, t.paused_at is not null paused,
 case when t.imported_at is null then coalesce(t.resolved_at,t.paused_at,now())>t.due_at end late,
 case when t.imported_at is null and t.reply_due is not null and (t.first_reply is not null or coalesce(t.resolved_at,t.paused_at,now())>t.reply_due)
 then coalesce(t.first_reply<=t.reply_due,false) end reply_ok,
 case when t.resolved_at>=t.created_at and (t.imported_at is null or t.source_resolved_at is not null) then extract(epoch from t.resolved_at-t.created_at)/3600 end AS hours,
 case when $4 then r.score end score,f.failure
 from tickets t left join ticket_ratings r on r.ticket_id=t.id
 left join equipment_incidents f on f.ticket_id=t.id and f.asset_id=t.asset_id where ${filterSql}
), summary as (select ${measures} from cohort),
by_day as (select day,count(*)::int opened,count(*) filter(where solved)::int solved from cohort group by day),
trend as (
 select (${today}-n)::text AS day,coalesce(d.opened,0) opened,coalesce(d.solved,0) solved
 from generate_series(0,$1::integer-1) n left join by_day d on d.day=${today}-n
), agents as (
 select u.id,u.name,${measures} from cohort c left join users u on u.id=c.assignee_id group by u.id
), assets as (
 select a.id,a.tag,a.name,count(*)::int incidents,count(*) filter(where failure)::int failures,count(*) filter(where failure is null)::int pending
 from cohort c join assets a on a.id=c.asset_id group by a.id order by failures desc,incidents desc,a.id limit 50
)
select (select row_to_json(s) from summary s) summary,
(select json_agg(d order by d.day) from trend d) trend,
coalesce((select json_agg(a order by a.total desc,a.id) from agents a),'[]') agents,
coalesce((select json_agg(a order by a.failures desc,a.incidents desc,a.id) from assets a),'[]') assets`;
export function reportRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/reports", async (req) => {
    staff(req);
    const { feedback } = await access(db, req);
    const { days, priority, agent } = filters.parse(req.query);
    const result = (
      await db.query(summarySql, [days, priority, agent, feedback])
    ).rows[0];
    return { ...result, feedback };
  });
  app.get("/api/reports/incidents", async (req) => {
    staff(req);
    const { days, priority, agent, asset_id, page } = filters
      .extend({
        asset_id: z.coerce.number().int().positive().max(2147483647).optional(),
        page: z.coerce.number().int().min(1).max(1000000).default(1),
      })
      .parse(req.query);
    const { rows } = await db.query(
      `select t.id,t.subject,t.asset_id,a.tag,t.created_at,f.failure,coalesce(f.revision,0) revision
 from tickets t join assets a on a.id=t.asset_id
 left join equipment_incidents f on f.ticket_id=t.id and f.asset_id=t.asset_id
 where ${filterSql} and ($4::int is null or t.asset_id=$4)
 order by t.created_at desc,t.id desc limit 26 offset $5`,
      [days, priority, agent, asset_id, (page - 1) * 25],
    );
    return { items: rows.slice(0, 25), more: rows.length > 25 };
  });
  app.put("/api/reports/incidents/:id", async (req) => {
    staff(req);
    const ticket = idParam(req);
    const { asset_id, revision, failure } = incident.parse(req.body);
    return transaction(db, async (tx) => {
      if (
        !(
          await tx.query(
            "select 1 from tickets where id=$1 and asset_id=$2 for update",
            [ticket, asset_id],
          )
        ).rowCount
      )
        fail(409, "Ticket link changed");
      const current = (
        await tx.query(
          "select revision from equipment_incidents where ticket_id=$1 and asset_id=$2",
          [ticket, asset_id],
        )
      ).rows[0];
      if ((current?.revision ?? 0) !== revision) fail(409, "Incident changed");
      await tx.query(
        "insert into equipment_incidents(ticket_id,asset_id,failure) values($1,$2,$3) on conflict(ticket_id,asset_id) do update set failure=excluded.failure,revision=equipment_incidents.revision+1",
        [ticket, asset_id, failure],
      );
      await audit(
        tx,
        "asset",
        asset_id,
        req.user.id,
        "Incident classification",
        { ticket, failure },
      );
      return { revision: revision + 1 };
    });
  });
}

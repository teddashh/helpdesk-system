import type { Pool, PoolClient } from "pg";
import type { FastifyInstance } from "fastify";
import { risk } from "./views.js";
import { z } from "zod";
import { staff, admin, idParam, audit } from "./auth.js";
import { transaction, fail } from "./db.js";
const id = z.number().int().positive().max(2147483647);
const name = z.string().trim().min(1).max(120);
const calendar = z
  .strictObject({
    zone: name,
    days: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((a) => new Set(a).size === a.length),
    start: z.number().int().min(0).max(23),
    end: z.number().int().min(1).max(24),
    holidays: z.array(z.iso.date()).max(365),
    pause: z.boolean(),
    response: id.max(10080),
  })
  .refine((c) => c.start < c.end, "Check working hours");
const team = z.strictObject({ name, members: z.array(id).min(1).max(500) });
const rule = z
  .strictObject({
    name,
    event: z.enum(["created", "macro", "overdue", "unanswered", "at_risk"]),
    position: z.number().int().min(1).max(9999).default(100),
    match_field: z.enum(["header", "subject", "body", "any"]).default("header"),
    category: name.optional(),
    contains: z.string().trim().max(180),
    team: id.optional(),
    owner: id.optional(),
    priority: z.enum(["Low", "Normal", "High", "Urgent"]).optional(),
    status: z.enum(["Open", "Pending", "Resolved", "Closed"]).optional(),
    reply: z.string().trim().min(1).max(40000).optional(),
  })
  .refine(
    (v) =>
      !(v.team && v.owner) &&
      !!(v.team || v.owner || v.priority || v.status || v.reply) &&
      (v.event === "macro" || (!v.reply && !v.status)),
    "Choose a routing action or a macro",
  );
async function apply(
  tx: PoolClient,
  ticket: number,
  ruleId: number,
  actor: number | null,
) {
  const {
    rows: [r],
  } = await tx.query(
    "select *,rule_owner(owner,team) assignee from desk_rules where id=$1 for share",
    [ruleId],
  );
  if (!r || !actor !== (r.event !== "macro"))
    fail(409, "Rule no longer matches");
  if (!r.assignee && (r.owner || r.team)) fail(409, "No active assignee");
  const {
    rows: [saved],
  } = await tx.query(
    "update tickets set status=coalesce($2,status),priority=coalesce($3,priority),assignee_id=coalesce($4,assignee_id),group_id=coalesce($5,group_id),resolved_at=case when $2 in ('Closed','Resolved') then coalesce(resolved_at,now()) when $2 is null then resolved_at end,version=version+1,updated_at=now() where id=$1 returning *",
    [ticket, r.status, r.priority, r.assignee, r.team],
  );
  if (r.reply)
    await tx.query(
      "insert into messages(ticket_id,author_id,body,internal) values($1,$2,$3,false)",
      [ticket, actor, r.reply],
    );
  if (process.env.SMTP_HOST)
    await tx.query(
      "insert into mail_queue(recipient,ticket_id,reason) select id,$1,$2 from users where active and id in($3,$4) and id is distinct from $5",
      [
        ticket,
        actor ? "Ticket updated" : "SLA escalation",
        saved.assignee_id,
        actor ? saved.requester_id : null,
        actor,
      ],
    );
  await audit(tx, "ticket", ticket, actor, r.event, {
    rule: r.name,
    assigned: saved.assignee_id,
  });
  return { version: saved.version };
}
export function escalate(db: Pool) {
  return transaction(db, async (tx) => {
    if (
      !(
        await tx.query(
          "select pg_try_advisory_xact_lock(739403,current_schema()::regnamespace::oid::int) ok",
        )
      ).rows[0].ok
    )
      return { processed: 0 };
    const { rows } =
      await tx.query(`select t.id,r.id as rule from tickets t join desk_rules r on
 ((r.event='at_risk' and ${risk}) or (r.event='overdue' and t.due_at<now()) or (r.event='unanswered' and t.first_reply is null and t.reply_due<now()))
 where t.status in ('Open','Pending') and t.paused_at is null and t.imported_at is null and rule_matches(r,t.subject,t.category,t.body)
 and not exists(select 1 from rule_runs where ticket_id=t.id and rule_id=r.id)
 and (coalesce(r.team,r.owner) is null or rule_owner(r.owner,r.team) is not null)
 order by t.id,r.position,r.id limit 50 for update of t skip locked`);
    for (const row of rows) {
      await apply(tx, row.id, row.rule, null);
      await tx.query("insert into rule_runs(rule_id,ticket_id) values($1,$2)", [
        row.rule,
        row.id,
      ]);
    }
    return { processed: rows.length };
  });
}
export function policyRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/policy", async (req) => {
    staff(req);
    const calendar = (
      await db.query(
        'select zone,days,start_hour as start,end_hour as "end",holidays::text[] holidays,pause,response from office_calendar',
      )
    ).rows[0];
    const teams = (await db.query("select * from desk_teams order by name"))
      .rows;
    const rules = (
      await db.query(
        "select r.*, (select count(*)::int from rule_runs where rule_id=r.id) runs from desk_rules r order by r.position,r.id",
      )
    ).rows;
    const response = (
      await db.query(
        "select jsonb_object_agg(priority,response_minutes) as response from sla",
      )
    ).rows[0].response;
    return { calendar, teams, rules, response };
  });
  app.put("/api/policy/response", async (req) => {
    admin(req);
    const minutes = id.max(10080).nullable();
    const targets = z
      .strictObject({
        Low: minutes,
        Normal: minutes,
        High: minutes,
        Urgent: minutes,
      })
      .parse(req.body);
    return transaction(db, async (tx) => {
      for (const [priority, duration] of Object.entries(targets)) {
        await tx.query("update sla set response_minutes=$2 where priority=$1", [
          priority,
          duration,
        ]);
      }
      await audit(tx, "sla", 0, req.user.id, "Response targets", targets);
      return targets;
    });
  });
  app.post("/api/policy/preview", async (req) => {
    admin(req);
    const input = z
      .strictObject({
        subject: z.string().trim().min(1).max(240),
        category: name,
        body: z.string().trim().max(40000),
      })
      .parse(req.body);
    const result = await db.query(
      "select name,id,position,priority,team,rule_owner(owner,team) as assignee from desk_routing($1,$2,$3)",
      [input.subject, input.category, input.body],
    );
    return result.rows[0] ?? { name: null };
  });
  app.put("/api/policy/calendar", async (req) => {
    admin(req);
    const c = calendar.parse(req.body);
    if (
      !(
        await db.query("select 1 from pg_timezone_names where name=$1", [
          c.zone,
        ])
      ).rowCount
    )
      fail(400, "Unknown time zone");
    return transaction(db, async (tx) => {
      await tx.query(
        "update office_calendar set zone=$1,days=$2,start_hour=$3,end_hour=$4,holidays=$5,pause=$6,response=$7",
        [c.zone, c.days, c.start, c.end, c.holidays, c.pause, c.response],
      );
      await audit(tx, "sla", 0, req.user.id, "Business calendar", c);
      return c;
    });
  });
  for (const kind of ["teams", "rules"] as const) {
    app.post("/api/policy/" + kind, async (req) => {
      admin(req);
      return transaction(db, async (tx) => {
        const v =
          kind === "teams" ? team.parse(req.body) : rule.parse(req.body);
        const ids = "members" in v ? v.members : v.owner ? [v.owner] : [];
        if (
          ids.length &&
          (
            await tx.query(
              "select id from users where id=any($1::int[]) and active and role<>'requester' for share",
              [ids],
            )
          ).rowCount !== ids.length
        )
          fail(400, "Choose active staff");
        const result =
          "members" in v
            ? await tx.query(
                "insert into desk_teams(name,members) values($1,$2) on conflict(name) do update set members=excluded.members returning id",
                [v.name, v.members],
              )
            : await tx.query(
                "insert into desk_rules(name,event,contains,team,owner,priority,status,reply,position,match_field,category) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id",
                [
                  v.name,
                  v.event,
                  v.contains,
                  v.team,
                  v.owner,
                  v.priority,
                  v.status,
                  v.reply,
                  v.position,
                  v.match_field,
                  v.category,
                ],
              );
        await audit(tx, kind, result.rows[0].id, req.user.id, "Saved", {
          name: v.name,
        });
        return result.rows[0];
      });
    });
    app.delete("/api/policy/" + kind + "/:id", async (req) => {
      admin(req);
      return transaction(db, async (tx) => {
        const i = idParam(req);
        if (
          !(await tx.query("delete from desk_" + kind + " where id=$1", [i]))
            .rowCount
        )
          fail(404, "Not found");
        await audit(tx, kind, i, req.user.id, "Deleted");
        return { id: i };
      });
    });
  }
  app.post("/api/tickets/:id/macro", async (req) => {
    staff(req);
    const tid = idParam(req),
      data = z.strictObject({ id, version: id }).parse(req.body);
    return transaction(db, async (tx) => {
      if (
        !(
          await tx.query(
            "select 1 from tickets where id=$1 and version=$2 and merged_into is null for update",
            [tid, data.version],
          )
        ).rowCount
      )
        fail(409, "Reload the ticket");
      return apply(tx, tid, data.id, req.user.id);
    });
  });
  app.post("/api/policy/run", async (req) => {
    admin(req);
    return escalate(db);
  });
}

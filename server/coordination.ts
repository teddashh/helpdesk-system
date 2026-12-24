import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { staff, audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";
import { appendReply } from "./tickets.js";
import { active } from "./views.js";

const id = z.number().int().positive().max(2147483647);
const items = z
  .array(z.strictObject({ id, version: id }))
  .min(1)
  .max(100);
const link = z.union([
  z.strictObject({ items, title: z.string().trim().min(1).max(180) }),
  z.strictObject({ items, incident: id, version: id }),
]);
const detail = z.string().trim().max(4000);
const progress = z.strictObject({
  version: id,
  impact: detail,
  cause: detail,
  workaround: detail,
  publicMessage: detail,
  audience: z.array(id).max(100),
  resolved: z.boolean(),
});
const eligible = "(" + active + " and t.imported_at is null)";
const detailQuery = `select i.*,
 (select json_agg(json_build_object('id',t.id,'subject',t.subject,'eligible',${eligible}) order by t.id)
 from desk_incident_members m join tickets t on t.id=m.ticket where m.incident=i.id) as members,
 coalesce((select json_agg(json_build_object('author',a.name,'body',u.body,'posted',u.posted,'at',u.created_at) order by u.revision desc)
 from desk_incident_updates u join users a on a.id=u.actor where u.incident=i.id and u.body<>'') ,'[]') as updates
 from desk_incidents i join desk_incident_members l on i.id=l.incident where l.ticket=$1
 order by l.released,i.id desc limit 1`;

export function coordinationRoutes(app: FastifyInstance, db: Pool) {
  const support = "/api/tickets/:id/coordination";
  app.get(support, async (req) => {
    staff(req);
    const ticket = idParam(req);
    const state = await db.query(
      "select t.activity,w.agent is not null as following,coalesce(w.seen<t.activity,false) as pending from tickets t left join desk_watches w on w.ticket=t.id and w.agent=$2 where t.id=$1",
      [ticket, req.user.id],
    );
    if (!state.rowCount) fail(404, "Ticket not found");
    return {
      ...state.rows[0],
      incident: (await db.query(detailQuery, [ticket])).rows[0] ?? null,
    };
  });
  app.put(support, async (req) => {
    staff(req);
    const ticket = idParam(req);
    const { following, activity } = z
      .strictObject({ following: z.boolean(), activity: id })
      .parse(req.body);
    return transaction(db, async (tx) => {
      const row = await tx.query(
        "select activity from tickets where id=$1 for share",
        [ticket],
      );
      if (row.rows[0]?.activity !== activity)
        fail(409, "Review the latest ticket activity");
      if (following)
        await tx.query(
          "insert into desk_watches(ticket,agent,seen) values($1,$2,$3) on conflict(ticket,agent) do update set seen=excluded.seen",
          [ticket, req.user.id, activity],
        );
      else
        await tx.query(
          "delete from desk_watches where ticket=$1 and agent=$2",
          [ticket, req.user.id],
        );
      return { following };
    });
  });
  app.post(support, async (req) => {
    staff(req);
    const ticket = idParam(req);
    const { assignee, body, version } = z
      .strictObject({ assignee: id, body: detail.min(1), version: id })
      .parse(req.body);
    return transaction(db, async (tx) => {
      const agent = await tx.query(
        "select name from users where id=$1 and role<>'requester' and active for share",
        [assignee],
      );
      if (!agent.rowCount) fail(400, "Choose an active staff member");
      const result = await tx.query(
        "update tickets t set assignee_id=$2,version=version+1 where t.id=$1 and t.version=$3 and " +
          active +
          " returning version",
        [ticket, assignee, version],
      );
      if (!result.rowCount) fail(409, "Select an active unchanged ticket");
      await appendReply(tx, ticket, req.user.id, null, {
        internal: true,
        body: "@" + agent.rows[0].name + " " + body,
      });
      await tx.query(
        "insert into desk_watches(ticket,agent,seen) values($1,$2,0) on conflict(ticket,agent) do update set seen=0",
        [ticket, assignee],
      );
      await audit(tx, "ticket", ticket, req.user.id, "Handed off", {
        assignee,
      });
      return result.rows[0];
    });
  });
  app.get("/api/incidents", async (req) => {
    staff(req);
    return (
      await db.query(
        "select id,title,version from desk_incidents where not resolved order by id desc",
      )
    ).rows;
  });
  app.post("/api/incidents", async (req) => {
    staff(req);
    const input = link.parse(req.body);
    return transaction(db, async (tx) => {
      const group =
        "incident" in input
          ? await tx.query(
              "update desk_incidents set version=version+1 where id=$1 and version=$2 and not resolved returning id,version",
              [input.incident, input.version],
            )
          : await tx.query(
              "insert into desk_incidents(title,creator) values($1,$2) returning id,version",
              [input.title, req.user.id],
            );
      if (!group.rowCount)
        fail(409, "Refresh the incident before linking tickets");
      const incident = group.rows[0].id;
      const prior = await tx.query(
        "select count(*)::int n from desk_incident_members where incident=$1",
        [incident],
      );
      if (prior.rows[0].n + input.items.length > 100)
        fail(400, "An incident can contain up to 100 tickets");
      const ids = input.items.map((r) => r.id);
      const locked = await tx.query(
        "select id,version from tickets t where t.id=any($1) and " +
          eligible +
          " order by t.id for update",
        [ids],
      );
      if (
        locked.rowCount !== ids.length ||
        input.items.some(
          (i) =>
            !locked.rows.some((r) => r.id === i.id && r.version === i.version),
        )
      )
        fail(
          409,
          "Select active, unchanged tickets outside the historical import",
        );
      const added = await tx.query(
        "insert into desk_incident_members(incident,ticket) select $1,unnest($2::int[]) on conflict do nothing",
        [incident, ids],
      );
      if (added.rowCount !== ids.length)
        fail(409, "A ticket already has an active incident");
      for (const ticket of ids)
        await audit(tx, "ticket", ticket, req.user.id, "Linked incident", {
          incident,
        });
      return group.rows[0];
    });
  });
  app.post("/api/incidents/:id", async (req) => {
    staff(req);
    const incident = idParam(req),
      d = progress.parse(req.body);
    return transaction(db, async (tx) => {
      const saved = await tx.query(
        "update desk_incidents set impact=$1,cause=$2,workaround=$3,resolved=$4,version=version+1 where id=$5 and version=$6 and not resolved returning version",
        [d.impact, d.cause, d.workaround, d.resolved, incident, d.version],
      );
      if (!saved.rowCount)
        fail(409, "Incident changed. Review the latest update.");
      // Lock every member in a stable order before comparing the operator's audience.
      const { rows } = await tx.query(
        "select t.id," +
          eligible +
          " eligible from desk_incident_members m join tickets t on t.id=m.ticket where m.incident=$1 order by t.id for update of t",
        [incident],
      );
      const recipients = d.publicMessage
        ? rows.filter((t) => t.eligible).map((t) => t.id)
        : [];
      if (
        (d.publicMessage && !recipients.length) ||
        recipients.length !== d.audience.length ||
        recipients.some((id, i) => id !== d.audience[i])
      )
        fail(409, "Audience changed. Review active recipients before posting.");
      for (const ticket of recipients)
        await appendReply(tx, ticket, req.user.id, null, {
          internal: false,
          body: d.publicMessage,
        });
      if (d.resolved)
        await tx.query(
          "update desk_incident_members set released=true where incident=$1",
          [incident],
        );
      const version = saved.rows[0].version;
      await tx.query(
        "insert into desk_incident_updates(incident,revision,actor,body,posted) values($1,$2,$3,$4,$5)",
        [incident, version, req.user.id, d.publicMessage, recipients.length],
      );
      await audit(
        tx,
        "incident",
        incident,
        req.user.id,
        d.resolved ? "Resolved" : "Updated",
        { version, recipients },
      );
      return { version, posted: recipients.length };
    });
  });
}

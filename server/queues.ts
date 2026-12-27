import { coordinationRoutes } from "./coordination.js";
import { active, views, unread } from "./views.js";
import { triageRoutes } from "./triage.js";
import { z } from "zod";
import type { Pool } from "pg";
import type { FastifyInstance } from "fastify";
import { fail } from "./db.js";
import { staff as requireStaff, idParam } from "./auth.js";
const day = z
  .union([z.iso.date().refine((d) => !d.startsWith("0000")), z.literal("")])
  .default("");
const dated = (v: { from: string; to: string }) =>
  !v.from || !v.to || v.from <= v.to;
const criteria = z.strictObject({
  from: day,
  to: day,
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(25),
  filter: z
    .enum([
      "all",
      "active",
      "my-overdue",
      "group",
      "risk",
      "attention",
      "following",
      "team",
      "unread",
      "mine",
      "unassigned",
      "overdue",
      "Open",
      "Pending",
      "Resolved",
      "Closed",
    ])
    .default("all"),
  category: z.string().trim().max(120).default(""),
  asc: z.enum(["0", "1"]).optional(),
  sort: z
    .enum([
      "id",
      "subject",
      "status",
      "category",
      "assignee",
      "requester",
      "priority",
      "due",
      "updated",
      "created",
    ])
    .default("updated"),
  priority: z.enum(["", "Low", "Normal", "High", "Urgent"]).default(""),
  q: z.string().trim().max(240).default(""),
});

const query = criteria.refine(dated, "Start date must precede end date");
const savedView = criteria
  .omit({ page: true, size: true })
  .extend({ name: z.string().trim().min(1).max(70) })
  .refine(dated, "Start date must precede end date");
const fields =
  "t.id,t.external_number,t.activity,t.group_id,g.name group_name,t.subject,t.created_at,t.priority,t.status,t.updated_at,t.due_at,t.paused_at,t.assignee_id,t.requester_id,t.asset_id,t.category,t.version,r.name requester,a.name assignee,s.tag asset_tag";
const joins =
  " from tickets t join users r on r.id=t.requester_id left join users a on a.id=t.assignee_id left join assets s on s.id=t.asset_id left join desk_teams g on g.id=t.group_id ";
export function queueRoutes(app: FastifyInstance, db: Pool) {
  triageRoutes(app, db);
  coordinationRoutes(app, db);
  app.get("/api/tickets/views", async (req) => {
    requireStaff(req);
    const { filter } = criteria.pick({ filter: true }).parse(req.query);
    return (
      await db.query(
        "select id,name,criteria from desk_views where owner=$1 and queue=$2 order by lower(name),id",
        [req.user.id, filter],
      )
    ).rows;
  });
  app.post("/api/tickets/views", async (req) => {
    requireStaff(req);
    const { filter, name, ...settings } = savedView.parse(req.body);
    const r = await db.query(
      "insert into desk_views(owner,queue,name,criteria) values($1,$2,$3,$4) on conflict do nothing returning id",
      [req.user.id, filter, name, settings],
    );
    if (!r.rowCount) fail(409, "A view with this name already exists");
    return r.rows[0];
  });
  app.delete("/api/tickets/views/:id", async (req) => {
    requireStaff(req);
    const r = await db.query(
      "delete from desk_views where owner=$1 and id=$2 returning id",
      [req.user.id, idParam(req)],
    );
    if (!r.rowCount) fail(404, "View not found");
    return r.rows[0];
  });
  app.get("/api/tickets/page", async (req) => {
    const f = query.parse(req.query);
    const staff = req.user.role !== "requester";
    const values: (number | string)[] = [req.user.id];
    const conditions: string[] = [];
    const arg = (value: string | number) => {
      values.push(value);
      return "$" + values.length;
    };
    conditions.push(staff ? "$1::int is not null" : "t.requester_id=$1");
    if (f.category) conditions.push("t.category=" + arg(f.category));
    if (f.priority) conditions.push("t.priority=" + arg(f.priority));
    switch (f.filter) {
      case "all":
        break;
      case "mine":
      case "my-overdue":
      case "group":
      case "risk":
      case "attention":
      case "following":
      case "team":
      case "unread":
      case "unassigned":
        if (!staff) fail(403, "Staff only");
        conditions.push(active, views[f.filter]);
        break;
      case "active":
        conditions.push(active);
        break;
      case "overdue":
        conditions.push(active, views.overdue);
        break;
      default:
        conditions.push("t.status=" + arg(f.filter));
    }
    if (f.from)
      conditions.push(
        "t.created_at>=" + arg(f.from + "T00:00:00Z") + "::timestamptz",
      );
    if (f.to)
      conditions.push(
        "t.created_at<" +
          arg(f.to + "T00:00:00Z") +
          "::timestamptz+interval '24 hours'",
      );
    let search = "",
      hits = "";
    if (f.q) {
      const numbered = /^#?([a-z0-9]+)-(\d+)$/i.exec(f.q);
      const keyword =
        numbered && numbered[1].toUpperCase() === req.desk.prefix
          ? "#" + numbered[2]
          : f.q;
      const needle = "lower(" + arg(keyword) + "::text)";
      // Restrict messages before reading a single filename or producing snippets.
      search = ` left join lateral (
        select m.id as match_id,substring(doc.raw from greatest(1,strpos(lower(doc.raw),${needle})-36) for 160) as snippet
        from messages m cross join lateral (
          select concat_ws(' ',m.body,m.filename,(select string_agg(f.filename,' ' order by position) from message_files f where f.message_id=m.id)) as raw
        ) doc
        where m.ticket_id=t.id ${staff ? "" : "and not m.internal"} and strpos(lower(doc.raw),${needle})>0
        order by m.id desc limit 1
      ) hit on true `;
      hits = ",hit.match_id,hit.snippet";
      conditions.push(
        `(hit.match_id is not null or strpos(lower(concat_ws(' ',t.subject,t.body,t.category,a.name,g.name,r.name,s.tag,t.external_number,'#'||t.id)),${needle})>0)`,
      );
    }
    const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
    const columns = {
      id: "t.id",
      subject: "lower(t.subject)",
      status: "t.status",
      category: "t.category",
      assignee: "lower(coalesce(a.name,g.name))",
      requester: "lower(r.name)",
      created: "t.created_at",
      updated: "t.updated_at",
      priority:
        "array_position(array['Urgent','High','Normal','Low'],t.priority)",
      due: "t.due_at",
    };
    const asc =
      f.asc === undefined
        ? !["id", "created", "updated"].includes(f.sort)
        : f.asc === "1";
    const order =
      (f.sort === "due" ? "(" + active + ") desc," : "") +
      columns[f.sort] +
      (asc ? " asc" : " desc") +
      // Match ticket_updated for newest-first paging. Only assignee is nullable.
      (f.sort === "assignee" ? " nulls last" : "");
    const countFrom = f.q ? joins + search : " from tickets t ";
    const result = await db.query(
      "select (select count(*)::int " +
        countFrom +
        where +
        ") total,coalesce((select json_agg(x) from (select " +
        fields +
        hits +
        ",coalesce((" +
        unread +
        "),false) as unread" +
        joins +
        search +
        where +
        " order by " +
        order +
        ",t.id desc limit " +
        arg(f.size) +
        " offset " +
        arg((f.page - 1) * f.size) +
        ") x),'[]') items",
      values,
    );
    return result.rows[0];
  });
  app.get("/api/dashboard", async (req) => {
    const scope = req.user.role === "requester" ? req.user.id : null;
    const where = " where ($1::int is null or t.requester_id=$1) and " + active;
    const [counts, tickets, stock, assets] = await Promise.all([
      db.query(
        "select count(*)::int active,count(*) filter(where t.assignee_id=$2)::int mine,count(*) filter(where t.paused_at is null and t.due_at<now())::int late from tickets t" +
          where,
        [scope, req.user.id],
      ),
      db.query(
        "select " + fields + joins + where + " order by t.due_at,t.id limit 8",
        [scope],
      ),
      db.query(
        "select status,count(*)::int n from assets where $1::int is null or assigned_to=$1 or id in (select asset_id from allocations where user_id=$1) group by status",
        [scope],
      ),
      scope
        ? db.query(
            "select id,name,tag from assets where assigned_to=$1 or id in (select asset_id from allocations where user_id=$1) order by tag limit 8",
            [scope],
          )
        : { rows: [] },
    ]);
    return {
      ...counts.rows[0],
      tickets: tickets.rows,
      assets: assets.rows,
      counts: Object.fromEntries(stock.rows.map((r) => [r.status, r.n])),
    };
  });
}

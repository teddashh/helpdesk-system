import { active, views, unread } from "./views.js";
import { triageRoutes } from "./triage.js";
import { z } from "zod";
import type { Pool } from "pg";
import type { FastifyInstance } from "fastify";
import { fail } from "./db.js";
const query = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(25),
  filter: z
    .enum([
      "all",
      "active",
      "my-overdue",
      "group",
      "risk",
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

const fields =
  "t.id,t.external_number,t.activity,t.group_id,g.name group_name,t.subject,t.created_at,t.priority,t.status,t.updated_at,t.due_at,t.paused_at,t.assignee_id,t.requester_id,t.asset_id,t.category,t.version,r.name requester,a.name assignee,s.tag asset_tag";
const joins =
  " from tickets t join users r on r.id=t.requester_id left join users a on a.id=t.assignee_id left join assets s on s.id=t.asset_id left join desk_teams g on g.id=t.group_id ";
export function queueRoutes(app: FastifyInstance, db: Pool) {
  triageRoutes(app, db);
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
    if (f.q)
      conditions.push(
        "strpos(lower(concat_ws(' ',t.subject,t.body,t.category,a.name,g.name,r.name,s.tag,t.external_number,'#'||t.id)),lower(" +
          arg(f.q) +
          "::text))>0",
      );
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
    const countFrom = f.q ? joins : " from tickets t ";
    const result = await db.query(
      "select (select count(*)::int " +
        countFrom +
        where +
        ") total,coalesce((select json_agg(x) from (select " +
        fields +
        ",coalesce((" +
        unread +
        "),false) as unread" +
        joins +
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

import { renewalRoutes } from "./renewals.js";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { staff, idParam } from "./auth.js";
import { fail } from "./db.js";
const amount = z.string().regex(/^\d{1,16}(\.\d{1,6})?$/);
const months = z
  .string()
  .regex(/^\d{1,4}$/)
  .refine((v) => +v <= 1200);
const date = z
  .string()
  .refine(
    (s) =>
      z.iso.date().safeParse(s.slice(0, 10)).success &&
      s.slice(0, 4) !== "0000" &&
      (s.length === 10 || /^[ T]\d\d:\d\d:\d\d$/.test(s.slice(10))),
  );
const fields: Record<string, z.ZodType> = {
  purchase_cost: amount,
  purchase_date: date,
  warranty_months: months,
  asset_eol_date: date,
  expiration_date: date,
  termination_date: date,
  min_amt: z.string().regex(/^\d{1,9}$/),
  depreciation_months: months,
  residual_value: amount,
};
export function validateFinance(
  details: Record<string, string>,
  previous?: Record<string, string>,
) {
  for (const [k, schema] of Object.entries(fields)) {
    if (
      details[k] &&
      details[k] !== previous?.[k] &&
      !schema.safeParse(details[k]).success
    )
      fail(400, "Invalid lifecycle field " + k);
  }
  if (
    details.residual_value &&
    Number(details.residual_value) > Number(details.purchase_cost || 0)
  )
    fail(400, "Residual value exceeds cost");
  if (
    Number(details.depreciation_months) &&
    (!details.purchase_date || !details.purchase_cost)
  )
    fail(400, "Enter purchase date and cost to calculate depreciation");
}
const filters = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000000).default(1),
  days: z.coerce.number().int().min(0).max(365).default(30),
  reason: z
    .enum([
      "",
      "eol",
      "stock",
      "warranty",
      "expiry",
      "audit",
      "service",
      "return",
    ])
    .default(""),
});
export function reportRoutes(app: FastifyInstance, db: Pool) {
  renewalRoutes(app, db);
  app.get("/api/assets/:id/value", async (req) => {
    staff(req);
    const data = await db.query(
      "select s.*,(select ticket_id from license_renewals where asset_id=s.id and deadline=s.expiry) renewal,warranty::text as warranty,expiry::text as expiry,eol::text as eol,purchased::text as purchased from stock_lifecycle s where id=$1",
      [idParam(req)],
    );
    if (!data.rowCount) fail(404, "Unknown asset");
    return data.rows[0];
  });
  app.get("/api/assets/reports", async (req) => {
    staff(req);
    const { page, days, reason } = filters.parse(req.query);
    const result = await db.query(
      `with inventory as materialized (select * from stock_lifecycle where status<>'Retired'),
 watch as (select id,tag,name,reason,due::text,available,threshold from inventory
 cross join lateral (values ('eol',eol),('expiry',expiry),('warranty',warranty),('service',service_due),('audit',next_audit),('return',return_due),('stock',case when threshold is not null and available<=threshold then current_date end))w(reason,due)
 where due<=current_date+$1::integer and ($2='' or reason=$2)),
 grouped as (select kind,count(*)::int as records,sum(quantity) as units,sum(available) as available,sum(cost) as cost,sum(value) as value,sum(maintenance) as maintenance from inventory group by kind order by kind)
 select coalesce((select json_agg(grouped) from grouped),'[]') as summary,
 (select count(*)::integer from watch) as total,
 coalesce((select json_agg(rows) from (select * from watch order by due,id,reason limit 25 offset $3) rows),'[]') as alerts`,
      [days, reason, (page - 1) * 25],
    );
    return result.rows[0];
  });
}

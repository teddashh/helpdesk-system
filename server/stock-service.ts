import { staff, idParam, audit } from "./auth.js";
import { z } from "zod";
import { fail, transaction } from "./db.js";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
const id = z.number().int().positive().max(2147483647);
const optionalDate = z.union([z.iso.date(), z.literal("")]).nullish();
const entry = z.strictObject({
  version: id,
  id: id.optional(),
  name: z.string().trim().min(1).max(255),
  type: z.string().trim().min(1).max(100),
  supplier: z.string().trim().max(255).nullish(),
  start_date: z.iso.date(),
  expected_completion_date: optionalDate,
  completed_at: optionalDate,
  cost: z
    .string()
    .regex(/^([0-9]{1,15}(\.[0-9]{1,4})?)?$/)
    .nullish(),
  notes: z.string().max(4000).optional(),
  archived: z.boolean().default(false),
});
export function maintenanceRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/assets/:id/maintenance", async (req) => {
    staff(req);
    return (
      await db.query(
        `select id, data->>'name' as name,data->>'type' as type,data->>'supplier' as supplier,
 coalesce(data->>'start_date',(created_at at time zone 'UTC')::date::text) as start_date,
 substring(data->>'completed_at',1,10) as completed_at, substring(data->>'expected_completion_date',1,10) as expected_completion_date,data->>'cost' as cost,coalesce(data->>'notes','') as notes,coalesce((data->>'archived')='true',false) as archived
 from work_orders where asset_id=$1 order by id desc`,
        [idParam(req)],
      )
    ).rows;
  });
  app.post("/api/assets/:id/maintenance", async (req) => {
    staff(req);
    const { version, id, ...changes } = entry.parse(req.body);
    const asset = idParam(req);
    if (
      [changes.completed_at, changes.expected_completion_date].some(
        (d) => d && d < changes.start_date,
      ) ||
      (changes.completed_at &&
        changes.completed_at > new Date().toISOString().slice(0, 10))
    )
      fail(400, "Check service dates");
    return transaction(db, async (tx) => {
      const changed = await tx.query(
        "update assets set version=version+1,updated_at=now() where id=$1 and version=$2 returning version",
        [asset, version],
      );
      if (!changed.rowCount) fail(409, "Asset changed. Refresh and retry.");
      if (id) {
        if (
          !(
            await tx.query(
              "select 1 from work_orders where asset_id=$1 and id=$2",
              [asset, id],
            )
          ).rowCount
        )
          fail(404, "Maintenance not found");
        await tx.query(
          "insert into work_edits(history_id,data) values($1,$2) on conflict(history_id) do update set data=excluded.data",
          [id, changes],
        );
        await audit(
          tx,
          "asset",
          asset,
          req.user.id,
          changes.archived ? "Maintenance archived" : "Maintenance revised",
          { id, ...changes },
        );
      } else
        await audit(tx, "asset", asset, req.user.id, "Maintenance", changes);
      return changed.rows[0];
    });
  });
}

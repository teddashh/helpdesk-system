import { z } from "zod";
import type { Pool } from "pg";
import type { FastifyInstance } from "fastify";
import { audit, staff } from "./auth.js";
import { fail, transaction } from "./db.js";
const id = z.number().int().positive().max(2147483647);
const name = z.string().trim().min(1).max(256).optional();
const changes = z.strictObject({
  records: z
    .array(z.strictObject({ id, version: id }))
    .min(1)
    .max(100),
  location: name,
  category: name,
  audit: z.boolean().default(false),
  next_audit: z.iso.date().optional(),
  note: z.string().trim().max(2000).optional(),
});
export function bulkRoutes(app: FastifyInstance, db: Pool) {
  app.post("/api/assets/batch", async (req) => {
    staff(req);
    const { records, ...edits } = changes.parse(req.body);
    if (!edits.audit && !edits.category && !edits.location && !edits.next_audit)
      fail(400, "Select a change");
    const ids = records.map((r) => r.id);
    if (new Set(ids).size !== ids.length) fail(400, "Duplicate asset");
    return transaction(db, async (tx) => {
      const rows = await tx.query(
        "select id,version from assets where not legal_hold and id=any($1::int[]) order by id for update",
        [ids],
      );
      const expected = new Map(records.map((r) => [r.id, r.version]));
      if (
        rows.rowCount !== records.length ||
        rows.rows.some((r) => expected.get(r.id) !== r.version)
      )
        fail(409, "Inventory changed. Re-select assets.");
      await tx.query(
        `update assets set location=coalesce($2,location),category=coalesce($3,category),last_audit=case when $4 then now() else last_audit end,next_audit=coalesce($5,next_audit),version=version+1,updated_at=now() where id=any($1::int[])`,
        [ids, edits.location, edits.category, edits.audit, edits.next_audit],
      );
      for (const id of ids)
        await audit(
          tx,
          "asset",
          id,
          req.user.id,
          edits.audit ? "Audited" : "Bulk update",
          edits,
        );
      return { updated: ids.length };
    });
  });
}

import { revision } from "./stock-version.js";
import type { Pool } from "pg";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { staff, idParam, audit } from "./auth.js";
import { fail, transaction } from "./db.js";
const id = z.number().int().positive().max(2147483647);
const file = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^\p{Cc}\\/]+$/u),
  base64: z.base64().min(4).max(6990508),
  version: id,
});
const route = z.object({ file: z.coerce.number().pipe(id) });
export function fileRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/assets/:id/files", async (req) => {
    staff(req);
    return (
      await db.query(
        "select f.id,f.name,octet_length(f.content) as size,f.uploaded_at,u.name as author from asset_files f join users u on u.id=f.actor where f.asset=$1 order by f.id desc",
        [idParam(req)],
      )
    ).rows;
  });
  app.post("/api/assets/:id/files", async (req) => {
    staff(req);
    const asset = idParam(req);
    const { name, base64, version } = file.parse(req.body);
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length > 5 * 1024 ** 2) fail(413, "File exceeds 5 MiB");
    return transaction(db, async (tx) => {
      await revision(tx, asset, version);
      const result = await tx.query(
        "insert into asset_files(asset,name,content,actor) values($1,$2,$3,$4) returning id",
        [asset, name, bytes, req.user.id],
      );
      await audit(tx, "asset", asset, req.user.id, "File uploaded", {
        name,
        size: bytes.length,
      });
      return result.rows[0];
    });
  });
  app.get("/api/assets/:id/files/:file", async (req, reply) => {
    staff(req);
    const row = (
      await db.query(
        "select name,content from asset_files where id=$1 and asset=$2",
        [route.parse(req.params).file, idParam(req)],
      )
    ).rows[0];
    if (!row) fail(404, "File not found");
    return reply
      .header(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(row.name).replaceAll("'", "%27"),
      )
      .type("application/octet-stream")
      .send(row.content);
  });
  app.post("/api/assets/:id/files/:file/remove", async (req) => {
    staff(req);
    const asset = idParam(req),
      { version } = z.strictObject({ version: id }).parse(req.body);
    return transaction(db, async (tx) => {
      await revision(tx, asset, version);
      const removed = (
        await tx.query(
          "delete from asset_files where id=$1 and asset=$2 returning name",
          [route.parse(req.params).file, asset],
        )
      ).rows[0];
      if (!removed) fail(404, "File not found");
      await audit(tx, "asset", asset, req.user.id, "File removed", removed);
      return removed;
    });
  });
}

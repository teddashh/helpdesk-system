import { feedbackRoutes } from "./feedback.js";
import { directoryRoutes } from "./directory.js";
import { equipmentRoutes } from "./equipment.js";
import { catalogRoutes } from "./catalog.js";
import { portalRoutes, allow } from "./portal.js";
import { z } from "zod";
import type { Pool } from "pg";
import type { FastifyInstance } from "fastify";
import { staff, admin, idParam, audit } from "./auth.js";
import { transaction, fail } from "./db.js";
const hours = z.number().int().min(1).max(8760);
const article = z.strictObject({
  title: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(40000),
  internal: z.boolean(),
});
export function settingsRoutes(app: FastifyInstance, db: Pool) {
  portalRoutes(app, db);
  feedbackRoutes(app, db);
  directoryRoutes(app, db);
  equipmentRoutes(app, db);
  catalogRoutes(app, db);
  app.get("/api/admin", async (req) => {
    admin(req);
    return {
      sla: (
        await db.query("select jsonb_object_agg(priority,hours) sla from sla")
      ).rows[0].sla,
      smtp: !!process.env.SMTP_HOST,
      integrations: (await db.query("select * from integrations order by name"))
        .rows,
      failed: (
        await db.query(
          "select count(*)::int n from mail_queue where sent_at is null and attempts>=8",
        )
      ).rows[0].n,
    };
  });
  app.put("/api/admin/sla", async (req) => {
    admin(req);
    const data = z
      .strictObject({ Low: hours, Normal: hours, High: hours, Urgent: hours })
      .parse(req.body);
    await transaction(db, async (tx) => {
      for (const [level, hours] of Object.entries(data))
        await tx.query("update sla set hours=$2 where priority=$1", [
          level,
          hours,
        ]);
      await audit(tx, "sla", 0, req.user.id, "Updated", data);
    });
    return data;
  });
  app.get(
    "/api/articles",
    async (req) =>
      (
        await db.query(
          "select * from articles where $1 or not internal order by title",
          [req.user.role !== "requester"],
        )
      ).rows,
  );
  for (const method of ["POST", "PUT", "DELETE"] as const)
    app.route({
      method,
      url: "/api/articles" + (method === "POST" ? "" : "/:id"),
      handler: async (req) => {
        staff(req);
        await allow(db, req, "knowledge");
        const data = method === "DELETE" ? null : article.parse(req.body);
        return transaction(db, async (tx) => {
          const result =
            data === null
              ? await tx.query(
                  "delete from articles where id=$1 returning id",
                  [idParam(req)],
                )
              : method === "POST"
                ? await tx.query(
                    "insert into articles(title,body,internal) values($1,$2,$3) returning id",
                    [data.title, data.body, data.internal],
                  )
                : await tx.query(
                    "update articles set title=$1,body=$2,internal=$3 where id=$4 returning id",
                    [data.title, data.body, data.internal, idParam(req)],
                  );
          if (!result.rowCount) fail(404, "Article not found");
          await audit(tx, "article", result.rows[0].id, req.user.id, method);
          return result.rows[0];
        });
      },
    });
}

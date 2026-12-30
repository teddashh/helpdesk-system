import { reportRoutes } from "./reports.js";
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
  external: z.boolean().default(false),
  category: z.string().trim().min(1).max(100).default("General"),
  stage: z.enum(["draft", "published", "archived"]).default("published"),
});
export function settingsRoutes(app: FastifyInstance, db: Pool) {
  portalRoutes(app, db);
  reportRoutes(app, db);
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
  app.get("/api/articles", async (req) => {
    const { manage } = z
      .strictObject({ manage: z.literal("1").optional() })
      .parse(req.query);
    if (manage) await allow(db, req, "knowledge");
    return (
      await db.query(
        `select a.id,a.external,a.title,a.body,a.internal,a.category,a.stage,a.version,a.created_at,a.updated_at,
 count(v.user_id)::int votes,count(*) filter(where v.helpful)::int positive,
 bool_or(v.helpful) filter(where v.user_id=$3) helpful
 from articles a left join article_votes v on a.id=v.article_id
 where ($1 or not a.internal) and ($2 or a.stage='published')
 group by a.id order by a.category,a.title,a.id`,
        [req.user.role !== "requester", !!manage, req.user.id],
      )
    ).rows;
  });
  app.put("/api/articles/:id/vote", async (req) => {
    const { helpful } = z
      .strictObject({ helpful: z.boolean() })
      .parse(req.body);
    const result = await db.query(
      `insert into article_votes(article_id,user_id,helpful) select id,$2,$3 from articles
 where id=$1 and stage='published' and (not internal or $4) on conflict(article_id,user_id) do update set helpful=excluded.helpful returning helpful`,
      [idParam(req), req.user.id, helpful, req.user.role !== "requester"],
    );
    if (!result.rowCount) fail(404, "Article unavailable");
    return result.rows[0];
  });
  app.get("/api/articles/:id/revisions", async (req) => {
    await allow(db, req, "knowledge");
    return (
      await db.query(
        `select r.version,r.title,r.body,r.stage,r.internal,r.category,r.created_at,u.name author
 from (select * from article_revisions where article_id=$1 union all
 select id,version,title,body,internal,category,stage,editor,coalesce(updated_at,created_at) from articles where id=$1) r
 left join users u on u.id=r.editor order by r.version desc`,
        [idParam(req)],
      )
    ).rows;
  });
  for (const method of ["POST", "PUT", "DELETE"] as const)
    app.route({
      method,
      url: "/api/articles" + (method === "POST" ? "" : "/:id"),
      handler: async (req) => {
        staff(req);
        return transaction(db, async (tx) => {
          await allow(tx, req, "knowledge");
          let result;
          if (method === "DELETE") {
            const { version } = z
              .strictObject({
                version: z.coerce.number().int().positive().optional(),
              })
              .parse(req.query);
            result = await tx.query(
              "delete from articles where id=$1 and ($2::int is null or version=$2) returning id",
              [idParam(req), version],
            );
          } else {
            const item =
              method === "POST"
                ? article.parse(req.body)
                : article
                    .extend({ version: z.number().int().positive() })
                    .parse(req.body);
            if (item.external) {
              admin(req);
              if (
                req.deskId === 1 ||
                req.desk.template !== "support" ||
                item.internal ||
                item.stage !== "published"
              )
                fail(
                  400,
                  "Only published customer support articles visible to requesters can be shared.",
                );
            }
            const args = [
              item.title,
              item.body,
              item.internal,
              item.category,
              item.stage,
              req.user.id,
              item.external,
            ];
            if ("version" in item) {
              const current = await tx.query(
                "select id from articles where id=$1 and version=$2 for update",
                [idParam(req), item.version],
              );
              if (!current.rowCount)
                fail(409, "Article changed. Reopen the editor.");
              await tx.query(
                "insert into article_revisions select id,version,title,body,internal,category,stage,editor,coalesce(updated_at,created_at) from articles where id=$1",
                [idParam(req)],
              );
              result = await tx.query(
                "update articles set title=$1,body=$2,internal=$3,category=$4,stage=$5,editor=$6,external=$7,updated_at=now(),version=version+1 where id=$8 returning id,version,external",
                [...args, idParam(req)],
              );
            } else
              result = await tx.query(
                "insert into articles(title,body,internal,category,stage,editor,external) values($1,$2,$3,$4,$5,$6,$7) returning id,version,external",
                args,
              );
          }
          if (!result.rowCount) fail(409, "Article changed. Please refresh.");
          await audit(
            tx,
            "article",
            result.rows[0].id,
            req.user.id,
            method,
            result.rows[0],
          );
          return result.rows[0];
        });
      },
    });
}

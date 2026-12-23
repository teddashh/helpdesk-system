import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { allow } from "./portal.js";
import { audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";

const rating = z.strictObject({
  score: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000),
});
const list = z.strictObject({
  review: z.enum(["0", "1"]).default("0"),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});
export function feedbackRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/portal/ratings", async (req) => {
    const { review, page } = list.parse(req.query);
    if (review === "1") await allow(db, req, "feedback");
    const where =
      review === "1"
        ? "r.ticket_id is not null"
        : "t.requester_id=$2 and t.status in ('Resolved','Closed')";
    const {
      rows: [result],
    } = await db.query(
      `with ratings as materialized (
 select t.id,t.subject,t.resolved_at,r.score,r.created_at from tickets t left join ticket_ratings r on t.id=r.ticket_id where ${where}
 ), visible as (
 select s.*,r.comment from (select * from ratings order by created_at desc nulls first,resolved_at desc,id desc limit 25 offset $1)s
 left join ticket_ratings r on r.ticket_id=s.id
 )
 select count(*)::int total,round(avg(score),2)::float average, count(score)::int rated,
 coalesce((select json_agg(v order by v.created_at desc nulls first,v.resolved_at desc,v.id desc) from visible v),'[]') items from ratings`,
      review === "1" ? [(page - 1) * 25] : [(page - 1) * 25, req.user.id],
    );
    return result;
  });
  app.put("/api/portal/ratings/:id", async (req) =>
    transaction(db, async (tx) => {
      const id = idParam(req);
      const { score, comment } = rating.parse(req.body);
      const row = (
        await tx.query(
          "select status from tickets where id=$1 and requester_id=$2 for update",
          [id, req.user.id],
        )
      ).rows[0];
      if (!row) fail(404, "Ticket not found");
      if (!["Resolved", "Closed"].includes(row.status))
        fail(409, "Rate a resolved or closed ticket");
      await tx.query(
        "insert into ticket_ratings(ticket_id,score,comment) values($1,$2,$3) on conflict(ticket_id) do update set score=excluded.score,comment=excluded.comment,created_at=now()",
        [id, score, comment],
      );
      await audit(
        tx,
        "ticket",
        id,
        req.user.id,
        "Satisfaction survey submitted",
      );
      return { score };
    }),
  );
}

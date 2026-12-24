import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Pool } from "pg";
import { staff, idParam, audit } from "./auth.js";
import { transaction, fail } from "./db.js";
const id = z.number().int().positive().max(2147483647);
const command = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.enum(["link", "unlink"]), target: id }),
  z.strictObject({ mode: z.literal("merge"), target: id, version: id }),
  z.strictObject({
    mode: z.literal("split"),
    message: id,
    subject: z.string().trim().min(1).max(240),
  }),
]);
export function relationRoutes(app: FastifyInstance, db: Pool) {
  app.put("/api/tickets/:id/presence", async (req) => {
    staff(req);
    const ticket = idParam(req);
    const { editing } = z
      .strictObject({ editing: z.boolean().nullable() })
      .parse(req.body);
    if (editing === null) {
      await db.query("delete from viewers where ticket=$1 and viewer=$2", [
        ticket,
        req.user.id,
      ]);
      return [];
    }
    await db.query(
      "insert into viewers(ticket,viewer,editing) values($1,$2,$3) on conflict(ticket,viewer) do update set seen=now(), editing=$3",
      [ticket, req.user.id, editing],
    );
    return (
      await db.query(
        "select u.name,v.editing from viewers v join users u on u.id=v.viewer where ticket=$1 and viewer<>$2 and u.active and u.role<>'requester' and seen>now()-interval '25 seconds'",
        [ticket, req.user.id],
      )
    ).rows;
  });
  app.get("/api/tickets/:id/relations", async (req) => {
    staff(req);
    return (
      await db.query(
        "select t.id,t.subject,t.status,r.kind from ticket_links r join tickets t on t.id=case when r.a=$1 then r.b else r.a end where a=$1 or b=$1 order by t.id desc",
        [idParam(req)],
      )
    ).rows;
  });
  app.post("/api/tickets/:id/relations", async (req) => {
    staff(req);
    const a = idParam(req),
      actor = req.user.id,
      c = command.parse(req.body);
    return transaction(db, async (tx) => {
      const target = c.mode === "split" ? null : c.target;
      if (target === a) fail(400, "Choose a different ticket");
      const { rows } = await tx.query(
        "select * from tickets where id in ($1,$2) order by id for update",
        [a, target],
      );
      const source = rows.find((r) => r.id === a);
      const dest = rows.find((r) => r.id === target);
      if (!source || (target && !dest)) fail(404, "Ticket not found");
      if (source.merged_into || dest?.merged_into)
        fail(409, "Use the merged ticket");
      let b = target;
      if (c.mode === "split") {
        const {
          rows: [msg],
        } = await tx.query(
          "select * from messages where id=$1 and ticket_id=$2 and not internal",
          [c.message, a],
        );
        if (!msg) fail(400, "Select a public reply");
        b = Number(
          (
            await tx.query(
              "insert into tickets(subject,body,requester_id,category,priority,asset_id,assignee_id,due_at) select $1,$2,$3,$4,$5,$6,$7,now()+hours*interval '1 hour' from sla where priority=$5 returning id",
              [
                c.subject,
                msg.body,
                source.requester_id,
                source.category,
                source.priority,
                source.asset_id,
                actor,
              ],
            )
          ).rows[0].id,
        );
        if (msg.attachment)
          await tx.query(
            `with copy as (
              insert into messages(ticket_id,author_id,body,internal,filename,attachment) values ($1,$2,'',false,$3,$4) returning id
            ) insert into message_files(message_id,position,filename,attachment)
              select copy.id,f.position,f.filename,f.attachment from copy cross join message_files f where f.message_id=$5`,
            [b, msg.author_id, msg.filename, msg.attachment, msg.id],
          );
      }
      if (!b) fail(400, "Missing destination");
      if (c.mode === "merge") {
        if (
          source.requester_id !== dest.requester_id ||
          source.version !== c.version
        )
          fail(409, "Check requester and revision");
        if (
          (
            await tx.query(
              "select 1 from ticket_origins where ticket_id in ($1,$2) union all select 1 from tickets where merged_into=$1",
              [a, b],
            )
          ).rowCount
        )
          fail(
            409,
            "Cannot merge externally managed tickets or a previous merge destination",
          );
        await tx.query(
          "insert into messages(ticket_id,author_id,body,internal,created_at) values($1,$2,$3,false,$4)",
          [
            b,
            source.requester_id,
            "#" + a + " " + source.subject + "\n" + source.body,
            source.created_at,
          ],
        );

        await tx.query("update mail_ids set ticket_id=$1 where ticket_id=$2", [
          b,
          a,
        ]);
        await tx.query("update messages set ticket_id=$1 where ticket_id=$2", [
          b,
          a,
        ]);
        await tx.query(
          "update tickets set status='Closed',merged_into=$2,resolved_at=coalesce(resolved_at,now()) where id=$1",
          [a, b],
        );
        await tx.query(
          "update tickets set version=version+1,updated_at=now() where id in ($1,$2)",
          [a, b],
        );
      }
      const pair = [Math.min(a, b), Math.max(a, b)];
      if (c.mode === "unlink") {
        if (
          !(
            await tx.query(
              "delete from ticket_links where a=$1 and b=$2 and kind='link'",
              pair,
            )
          ).rowCount
        )
          fail(409, "No removable link");
      } else {
        const saved = await tx.query(
          "insert into ticket_links(a,b,kind) values ($1,$2,$3) on conflict(a,b) do update set kind=$3 where $3='merge'",
          [...pair, c.mode],
        );
        if (!saved.rowCount) fail(409, "Already related");
      }
      await audit(tx, "ticket", a, actor, c.mode, { other: b });
      await audit(tx, "ticket", b, actor, c.mode, { other: a });
      return { id: b };
    });
  });
}

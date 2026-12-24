import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { access, allow } from "./portal.js";
import { audit, idParam } from "./auth.js";
import { assign, type Stock } from "./assets.js";
import { transaction, fail } from "./db.js";

const note = z.string().trim().max(2000);
const decisionSchema = z.strictObject({
  decision: z.enum(["approved", "rejected", "cancelled"]),
  note,
});
const signature = z.strictObject({
  accepted: z.literal(true),
  quantity: z.number().int().positive(),
  signature: z.string().trim().min(1).max(150),
});
const search = z.strictObject({
  q: z.string().trim().max(191).default(""),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});

export function equipmentRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/portal/equipment", async (req) => {
    const { catalog } = await access(db, req);
    const { q, page } = search.parse(req.query);
    return (
      await db.query(
        `select a.id,a.tag,a.kind,a.model,a.name, coalesce(e.published,false) published,
 a.quantity-a.unavailable-coalesce((select sum(quantity)::int from allocations where asset_id=a.id),0) available
 from assets a left join portal_equipment e on e.asset_id=a.id
 where (e.published or $1) and not a.legal_hold and a.service_state not in ('Out of service','Archived') and a.status in ('Ready','Deployed') and (a.kind<>'License' or (license_deadline(a.details)<=current_date) is not true) and strpos(lower(concat_ws(' ',a.tag,a.name,a.model,a.kind)),lower($2))>0
 order by e.published desc nulls last,a.name,a.id limit 26 offset $3`,
        [catalog, q, (page - 1) * 25],
      )
    ).rows;
  });
  app.put("/api/portal/equipment/:id", async (req) =>
    transaction(db, async (tx) => {
      await allow(tx, req, "catalog");
      const id = idParam(req);
      const { published } = z
        .strictObject({ published: z.boolean() })
        .parse(req.body);
      await tx.query(
        "insert into portal_equipment values($1,$2) on conflict(asset_id) do update set published=excluded.published",
        [id, published],
      );
      await audit(tx, "asset", id, req.user.id, "Portal visibility", {
        published,
      });
      return { published };
    }),
  );
  app.post("/api/portal/equipment/:id/request", async (req) =>
    transaction(db, async (tx) => {
      const id = idParam(req);
      const input = z.strictObject({ note: note.min(1) }).parse(req.body);
      const {
        rows: [stock],
      } = await tx.query(
        `select a.id from assets a join portal_equipment e on e.asset_id=a.id where a.id=$1 and e.published and not a.legal_hold and a.service_state not in ('Out of service','Archived') and a.status in ('Ready','Deployed') and (a.kind<>'License' or (license_deadline(a.details)<=current_date) is not true)
 and a.quantity>a.unavailable+coalesce((select sum(quantity) from allocations where asset_id=a.id),0) for share of a,e`,
        [id],
      );
      if (!stock) fail(409, "Item is not available");
      const result = await tx.query(
        "insert into equipment_requests(requester_id,asset_id,note) values($1,$2,$3) returning id",
        [req.user.id, id, input.note],
      );
      await audit(
        tx,
        "asset",
        id,
        req.user.id,
        "Equipment requested",
        result.rows[0],
      );
      return result.rows[0];
    }),
  );
  app.get("/api/portal/requests", async (req) => {
    const { approval } = await access(db, req);
    return (
      await db.query(
        `select r.*,u.name requester,d.name reviewer,a.tag,a.name,p.signature,p.signed_at
 from equipment_requests r join users u on u.id=r.requester_id join assets a on a.id=r.asset_id
 left join users d on d.id=r.decided_by left join portal_receipts p on p.allocation_id=r.allocation_id
 where r.requester_id=$1 or $2 order by (r.status='pending') desc,r.id desc`,
        [req.user.id, approval],
      )
    ).rows;
  });
  app.put("/api/portal/requests/:id", async (req) =>
    transaction(db, async (tx) => {
      const { decision, note } = decisionSchema.parse(req.body);
      if (decision !== "cancelled") await allow(tx, req, "approval");
      if (decision === "rejected" && !note)
        fail(400, "Please explain the rejection");
      const {
        rows: [r],
      } = await tx.query(
        "select * from equipment_requests where id=$1 for update",
        [idParam(req)],
      );
      if (!r) fail(404, "No such request");
      if ((decision === "cancelled") !== (r.requester_id === req.user.id))
        fail(
          403,
          "Employees can only cancel their own requests. Another reviewer must decide.",
        );
      if (r.status !== "pending") fail(409, "Already decided");
      let allocation: number | undefined;
      if (decision === "approved") {
        const {
          rows: [stock],
        } = await tx.query<Stock>(
          `select a.id,a.version,a.kind,a.quantity,a.status,a.unavailable from assets a where a.id=$1 for update`,
          [r.asset_id],
        );
        if (
          !(
            await tx.query(
              "select 1 from portal_equipment where asset_id=$1 and published for share",
              [stock.id],
            )
          ).rowCount
        )
          fail(409, "Item removed from catalog");
        stock.used = (
          await tx.query(
            "select coalesce(sum(quantity),0)::int used from allocations where asset_id=$1",
            [stock.id],
          )
        ).rows[0].used;
        const event = await assign(tx, stock, {
          version: stock.version,
          user_id: r.requester_id,
          quantity: 1,
          note,
        });
        allocation = event.allocation_id;
        await tx.query(
          "update assets set version=version+1,updated_at=now() where id=$1",
          [stock.id],
        );
        await audit(tx, "asset", r.asset_id, req.user.id, "Checked out", {
          ...event,
          request: r.id,
        });
      }
      await tx.query(
        "update equipment_requests set status=$2,response=$3,decided_by=$4,allocation_id=$5,decided_at=now() where id=$1",
        [r.id, decision, note, req.user.id, allocation],
      );
      await audit(
        tx,
        "asset",
        r.asset_id,
        req.user.id,
        "Equipment request " + decision,
        { request: r.id },
      );
      return { decision, allocation };
    }),
  );
  app.get(
    "/api/portal/receipts",
    async (req) =>
      (
        await db.query(
          `select l.id,l.asset_id,l.quantity,l.checked_out,a.name,a.tag,p.signature,p.signed_at,p.quantity signed_quantity from allocations l join assets a on a.id=l.asset_id left join portal_receipts p on p.allocation_id=l.id where l.user_id=$1 order by p.signed_at desc nulls first,l.id desc`,
          [req.user.id],
        )
      ).rows,
  );
  app.post("/api/portal/receipts/:id", async (req) =>
    transaction(db, async (tx) => {
      const input = signature.parse(req.body);
      const {
        rows: [row],
      } = await tx.query(
        "select l.asset_id,l.quantity,u.name from allocations l join users u on u.id=l.user_id where l.id=$1 and l.user_id=$2 for update of l",
        [idParam(req), req.user.id],
      );
      if (!row) fail(404, "Assignment not found");
      if (row.quantity !== input.quantity)
        fail(409, "Quantity changed. Confirm the new amount.");
      if (row.name.trim() !== input.signature)
        fail(400, "Use your account name");
      const result = await tx.query(
        "insert into portal_receipts(allocation_id,asset_id,user_id,quantity,signature) values($1,$2,$3,$4,$5) returning signed_at",
        [
          idParam(req),
          row.asset_id,
          req.user.id,
          row.quantity,
          input.signature,
        ],
      );
      await audit(tx, "asset", row.asset_id, req.user.id, "Receipt signed", {
        allocation_id: idParam(req),
        ...input,
        ...result.rows[0],
      });
      return result.rows[0];
    }),
  );
}

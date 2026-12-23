import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { staff, idParam } from "./auth.js";
import { fail, transaction } from "./db.js";
const query = z.strictObject({
  page: z.coerce.number().int().positive().max(40000000).default(1),
});
export async function numberSeats(tx: PoolClient, item: number) {
  const {
    rows: [state],
  } = await tx.query(
    `select a.quantity as capacity,p.total as occupied,a.unavailable-coalesce(p.retired,0) retired,
  coalesce((select sum(quantity) from allocations where asset_id=a.id),0)+a.unavailable-p.total as missing
  from assets a cross join lateral(select count(*) filter(where allocation_id is null) retired,count(*) total from license_positions where asset_id=a.id)p
  where a.id=$1 and a.kind='License' for update of a`,
    [item],
  );
  if (!state) fail(404, "License not found");
  const missing = Number(state.missing);
  if (missing > 0) {
    const result = await tx.query(
      `with demand as (
 select l.id from allocations l cross join lateral generate_series(1,l.quantity) n where l.asset_id=$1 and not exists(select 1 from license_positions where allocation_id=l.id)
 union all select null::integer from generate_series(1,$2::int)
 ), targets as (select id,row_number() over(order by id) n from demand),
 free as (select number,row_number() over() n from
 (select generate_series(1,$3::int) number) slots
 where not exists(select 1 from license_positions where asset_id=$1 and seat=number) limit $4)
 insert into license_positions(asset_id,seat,allocation_id)
 select $1,number,id from free join targets using(n)`,
      [
        item,
        Number(state.retired),
        Math.min(Number(state.occupied) + missing, state.capacity),
        missing,
      ],
    );
    if (result.rowCount !== missing) fail(409, "License count mismatch");
  }
  return state.capacity as number;
}
export async function reserveSeat(
  tx: PoolClient,
  item: number,
  seat: number,
  allocation: number,
) {
  const saved = await tx.query(
    "insert into license_positions(asset_id,seat,allocation_id) values($1,$2,$3) on conflict do nothing",
    [item, seat, allocation],
  );
  if (!saved.rowCount) fail(409, "Seat occupied");
}
export async function releaseSeat(
  tx: PoolClient,
  item: number,
  allocation: number,
  qty: number,
  seat?: number,
) {
  await numberSeats(tx, item);
  const positions = await tx.query(
    `select seat from license_positions where asset_id=$1 and allocation_id=$2 and ($3::int is null or seat=$3) order by seat desc limit $4`,
    [item, allocation, seat, qty],
  );
  if (positions.rowCount !== qty) fail(409, "Seat no longer assigned");
  const values = [item, positions.rows.map((r) => r.seat)];
  const held = (
    await tx.query(
      "select 1 from assets where id=$1 and lower(details->>'reassignable') in ('0','false','no')",
      [item],
    )
  ).rowCount;
  await tx.query(
    (held
      ? "update license_positions set allocation_id=null"
      : "delete from license_positions") +
      " where asset_id=$1 and seat=any($2::int[])",
    values,
  );
}
export function licenseRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/assets/:id/seats", async (req) => {
    staff(req);
    const item = idParam(req),
      { page } = query.parse(req.query);
    return transaction(db, async (tx) => {
      await tx.query("select 1 from assets where id=$1 for update", [item]);
      const capacity = await numberSeats(tx, item);
      return (
        await tx.query(
          `select i as seat,p.seat is not null as occupied,p.allocation_id,concat_ws(' · ',u.name,a.tag,l.target_location) recipient,l.due_at::text
 from generate_series($2::int,$3::int) i
 left join license_positions p on p.asset_id=$1 and p.seat=i
 left join allocations l on p.allocation_id=l.id
 left join users u on u.id=l.user_id
 left join assets a on l.target_asset_id=a.id order by i`,
          [item, 25 * (page - 1) + 1, Math.min(capacity, page * 25)],
        )
      ).rows;
    });
  });
}

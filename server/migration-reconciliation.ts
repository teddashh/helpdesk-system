import type { PoolClient } from "pg";

export type Snapshot = {
  identity: string | null;
  hold: boolean;
  seats: number;
  unavailable: number;
  custody: string[];
};

function totals() {
  return {
    people: 0,
    hardware: 0,
    held: 0,
    licenses: 0,
    seats: 0,
    assignedSeats: 0,
    unavailableSeats: 0,
  };
}
function count(t: ReturnType<typeof totals>, table: string, row: Snapshot) {
  if (table === "users") t.people++;
  if (table === "assets") {
    t.hardware++;
    if (row.hold) t.held++;
  }
  if (table === "licenses") {
    t.licenses++;
    t.seats += row.seats;
    t.unavailableSeats += row.unavailable;
    t.assignedSeats += row.custody.length;
  }
}

// Compare each source identifier separately. Matching counts can hide swapped devices or seats.
export async function reconcileInventory(
  tx: PoolClient,
  expected: Map<string, Snapshot>,
) {
  const report = {
    source: totals(),
    target: totals(),
    differences: 0,
    examples: [] as { table: string; id: string; fields: string[] }[],
  };
  function mismatch(table: string, id: string, fields: string[]) {
    report.differences++;
    if (report.examples.length < 25)
      report.examples.push({ table, id, fields });
  }
  for (const [key, row] of expected)
    count(report.source, key.split(":")[0], row);
  const actual = await tx.query<{
    source_table: string;
    source_id: string;
    identity: string | null;
    hold: boolean;
    seats: number;
    unavailable: number;
    custody: unknown[] | null;
  }>(`select m.source_table,m.source_id::text,
 case m.source_table when 'users' then lower(u.email) when 'assets' then a.tag else a.name end as identity,
 coalesce(a.legal_hold,false) as hold,
 case when a.kind='License' then a.quantity else 0 end as seats,
 coalesce(a.unavailable,0) as unavailable, l.custody
 from snipe_map m left join users u on m.source_table='users' and u.id=m.target_id
 left join assets a on a.id=m.target_id and ((m.source_table='licenses' and a.kind='License') or (m.source_table='assets' and a.kind='Hardware'))
 left join (select asset_id, json_agg(json_build_array(user_id,target_asset_id,target_location)) as custody from allocations group by asset_id) l on l.asset_id=a.id
 where m.source_table in ('users','assets','licenses') order by m.source_table,m.source_id`);
  for (const row of actual.rows) {
    const { source_table: table, source_id: id } = row;
    const key = table + ":" + id;
    const plan = expected.get(key);
    expected.delete(key);
    const item: Snapshot = {
      identity: row.identity,
      hold: row.hold,
      seats: row.seats,
      unavailable: row.unavailable,
      custody: (row.custody ?? []).map((x) => JSON.stringify(x)).sort(),
    };
    if (item.identity !== null) count(report.target, table, item);
    if (!plan) {
      mismatch(table, id, ["missingSource"]);
      continue;
    }
    if (item.identity === null) {
      mismatch(table, id, ["missingTarget"]);
      continue;
    }
    const fields = ["identity", "hold", "seats", "unavailable"] as const;
    const errors: string[] = fields.filter(
      (field) => plan[field] !== item[field],
    );
    if (JSON.stringify(plan.custody.sort()) !== JSON.stringify(item.custody))
      errors.push("custody");
    if (errors.length) mismatch(table, id, errors);
  }
  for (const key of expected.keys()) {
    const [table, id] = key.split(":");
    mismatch(table, id, ["missingTarget"]);
  }
  return report;
}

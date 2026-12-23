import type { PoolClient } from "pg";
import { fail } from "./db.js";
export async function revision(tx: PoolClient, item: number, version: number) {
  const changed = await tx.query<{ version: number }>(
    "update assets set version=version+1,updated_at=now() where id=$1 and version=$2 and not legal_hold returning version",
    [item, version],
  );
  if (!changed.rowCount) fail(409, "Asset changed. Refresh and retry.");
  return changed.rows[0];
}

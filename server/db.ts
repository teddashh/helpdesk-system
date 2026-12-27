import type { Pool, PoolClient } from "pg";
import { readFile } from "node:fs/promises";
export async function transaction<T>(
  db: Pool,
  run: (tx: PoolClient) => Promise<T>,
) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    const result = await run(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}
const readSchema = (file: string) =>
  readFile(new URL("./" + file + ".sql", import.meta.url), "utf8");
export async function installSchema(tx: PoolClient) {
  for (const file of ["schema", "policy", "inventory", "portal"])
    await tx.query(await readSchema(file));
}
export async function migrate(db: Pool) {
  await transaction(db, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(739401)");
    await installSchema(tx);
    await tx.query(await readSchema("desks"));
    // Do not advance the sequence on restart or reconfigure existing workspaces.
    await tx.query(
      "insert into service_desks(name,prefix,template,inventory,knowledge) select $1,'IT','it',true,true where not exists(select from service_desks where id=1)",
      [process.env.HELPDESK_NAME || "Relay Desk"],
    );
    const { rows } = await tx.query(
      "select namespace from service_desks where id>1 order by id",
    );
    for (const { namespace } of rows) {
      await tx.query("select set_config('search_path',$1,true)", [namespace]);
      await installSchema(tx);
    }
  });
}
export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}

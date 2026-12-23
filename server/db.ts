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
export async function migrate(db: Pool) {
  const schema = await readFile(
    new URL("./schema.sql", import.meta.url),
    "utf8",
  );
  await transaction(db, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(739401)");
    await tx.query(schema);
    await tx.query(
      await readFile(new URL("./policy.sql", import.meta.url), "utf8"),
    );
    await tx.query(
      await readFile(new URL("./inventory.sql", import.meta.url), "utf8"),
    );
    await tx.query(
      await readFile(new URL("./portal.sql", import.meta.url), "utf8"),
    );
  });
}
export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}

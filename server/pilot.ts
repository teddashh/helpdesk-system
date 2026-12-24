import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { z } from "zod";
import { audit } from "./auth.js";
import { transaction } from "./db.js";
const label = z
  .string()
  .trim()
  .min(1)
  .max(191)
  .regex(/^[^<>\p{Cc}]+$/u);
const ref = z.object({ name: label }).nullish();
const hardware = z.object({
  id: z.number().int().positive().max(2147483647),
  asset_tag: label,
  serial: label,
  name: z.string().trim().max(191).nullish(),
  model: z.object({ name: label }),
  assigned_to: z.null(),
  deleted_at: z.null(),
  status_label: z.object({
    name: label.regex(/^(ready to deploy|spare|ready)$/i),
    status_meta: z.literal("deployable"),
  }),
  manufacturer: ref,
  category: ref,
  location: ref,
  company: ref,
  custom_fields: z.record(z.string(), z.unknown()).nullish(),
});
class Unsafe extends Error {}
export function pilot(db: Pool, raw: unknown, args: string[]) {
  return transaction(db, async (tx) => {
    const parsed = hardware.safeParse(raw);
    if (!parsed.success)
      throw new Unsafe(
        "Require one active, unassigned, deployable spare with an ID, tag, model and serial",
      );
    const { custom_fields, ...item } = parsed.data;
    if (
      Object.keys(custom_fields ?? {}).some((field) =>
        /hold|legal|retir|archiv|decom|停用|保全/i.test(field),
      )
    )
      throw new Unsafe("Custody fields need a full review");
    const digest = createHash("sha256")
      .update(JSON.stringify(item))
      .digest("hex");
    const apply =
      args[0] === "apply" && args.length === 2 && args[1] === digest;
    if (!apply && !(args.length === 1 && args[0] === "preview"))
      throw new Unsafe("Expected preview or apply with the matching digest");
    if (apply)
      await tx.query(
        "lock table assets,snipe_map,inventory_pilot in share row exclusive mode",
      );
    const previous = (
      await tx.query("select target_id,digest from inventory_pilot")
    ).rows[0];
    if (previous) {
      if (previous.digest !== digest) throw new Unsafe("Pilot limit reached");
      return { digest, target: previous.target_id as number, inserted: 0 };
    }
    const duplicate = await tx.query(
      `select 1 from assets where lower(trim(tag))=lower($1) or lower(trim(serial))=lower($2)
 union all select 1 from snipe_map where source_table='assets' limit 1`,
      [item.asset_tag, item.serial],
    );
    if (duplicate.rowCount)
      throw new Unsafe("Existing hardware mapping, tag or serial");
    if (!apply) return { digest, target: null, inserted: 0 };
    const details = {
      source_table: "assets",
      source_id: String(item.id),
      manufacturer: item.manufacturer?.name,
      company: item.company?.name,
      source_status: item.status_label.name,
    };
    const target: number = (
      await tx.query(
        `insert into assets(tag,name,serial,model,category,location,status,kind,details) values($1,$2,$3,$4,$5,$6,'Ready','Hardware',$7) returning id`,
        [
          item.asset_tag,
          item.name || item.model.name,
          item.serial,
          item.model.name,
          item.category?.name,
          item.location?.name,
          details,
        ],
      )
    ).rows[0].id;
    await tx.query("insert into snipe_map values('assets',$1,$2)", [
      item.id,
      target,
    ]);
    await tx.query(
      "insert into inventory_pilot(source_id,target_id,digest) values($1,$2,$3)",
      [item.id, target, digest],
    );
    await tx.query("select initialize_inventory_state()");
    await audit(tx, "asset", target, null, "Single hardware pilot", {
      source: item.id,
      digest,
    });
    return { digest, target, inserted: 1 };
  });
}
async function main() {
  if (!process.env.DATABASE_URL || process.stdin.isTTY)
    throw new Unsafe(
      "Provide DATABASE_URL and one hardware JSON object on stdin",
    );
  const db = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
  });
  try {
    const bytes: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 262144) throw new Unsafe("Export too large");
      bytes.push(chunk);
    }
    const result = await pilot(
      db,
      JSON.parse(Buffer.concat(bytes).toString()),
      process.argv.slice(2),
    );
    console.log(JSON.stringify(result));
  } finally {
    await db.end();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch((e) => {
    console.error(
      e instanceof Unsafe
        ? e.message
        : "Pilot failed. Verify export and database.",
    );
    process.exitCode = 1;
  });

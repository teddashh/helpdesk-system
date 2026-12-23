import { validateFinance } from "./stock-reports.js";
import type { Pool, PoolClient } from "pg";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit, staff } from "./auth.js";
import { fail, transaction } from "./db.js";
const text = z.string().trim().max(200);
const field = z.strictObject({
  name: text
    .min(1)
    .max(128)
    .refine(
      (k) =>
        !/^(source_id$|source_table$|intune\.|__proto__$|constructor$|prototype$|supplier$|manufacturer$|purchase_cost$|purchase_date$|depreciation_months$|warranty_months$|expiration_date$|asset_eol_date$|min_amt$|residual_value$|reassignable$)/i.test(
          k,
        ),
    ),
  type: z.enum(["text", "number", "date", "choice"]),
  required: z.boolean().default(false),
  options: z.array(text.min(1)).max(100).default([]),
});
const positive = z.number().int().positive().max(2147483647);
const entry = z.strictObject({
  id: positive.optional(),
  version: positive.optional(),
  kind: z.enum(["Model", "Manufacturer", "Supplier"]),
  name: text.min(1),
  email: z.union([z.email().max(254), z.literal("")]).default(""),
  notes: z.string().trim().max(2000).default(""),
  maker: text.default(""),
  archived: z.boolean().default(false),
  fields: z.array(field).max(48).default([]),
});
type Entry = z.infer<typeof entry>;
export async function validateModel(
  tx: PoolClient,
  model: string | null | undefined,
  details: Record<string, string>,
  old?: { model: string | null; details: Record<string, string> },
) {
  validateFinance(details, old?.details);
  const definition = (
    await tx.query<Entry>(
      "select fields,archived,maker from stock_catalog where kind='Model' and name=$1 for share",
      [model],
    )
  ).rows[0];
  if (definition?.archived && old?.model !== model) fail(400, "Model archived");
  for (const key of ["manufacturer", "supplier"]) {
    if (details[key] && details[key] !== old?.details[key]) {
      const vendor = await tx.query(
        "select 1 from stock_catalog where lower(kind)=$1 and name=$2 and archived for share",
        [key, details[key]],
      );
      if (vendor.rowCount) fail(400, "Catalog entry archived");
    }
  }
  for (const spec of definition?.fields ?? []) {
    const val = Object.hasOwn(details, spec.name)
      ? details[spec.name]?.trim()
      : "";
    if (!val) {
      if (spec.required) fail(400, "Required field " + spec.name);
      continue;
    }
    if (
      (spec.type === "number" && !/^-?\d+(\.\d+)?$/.test(val)) ||
      (spec.type === "date" && !z.iso.date().safeParse(val).success) ||
      (spec.type === "choice" && !spec.options.includes(val))
    )
      fail(400, "Invalid field " + spec.name);
  }
}
export function catalogRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/assets/catalog", async (req) => {
    staff(req);
    const entries = (
      await db.query("select * from stock_catalog order by kind,name")
    ).rows;
    const locations = (
      await db.query("select to_regclass('organization_tree') as view")
    ).rows[0].view
      ? (
          await db.query(
            "select path from organization_tree where kind='Location' order by path",
          )
        ).rows.map((r) => r.path)
      : [];
    return { entries, locations };
  });
  app.post("/api/assets/catalog", async (req) => {
    staff(req);
    const { id, version, kind, name, email, notes, maker, archived, fields } =
      entry.parse(req.body);
    if (!!id !== !!version) fail(400, "Provide id and version together");
    if (kind !== "Model" && (fields.length || maker))
      fail(400, "Manufacturers and suppliers cannot contain model fields");
    if (
      new Set(fields.map((f) => f.name.toLowerCase())).size !== fields.length ||
      fields.some(
        (f) =>
          f.type === "choice" &&
          (!f.options.length || new Set(f.options).size !== f.options.length),
      )
    )
      fail(400, "Enter unique field names and distinct choices");
    return transaction(db, async (tx) => {
      if (
        maker &&
        !(
          await tx.query(
            "select 1 from stock_catalog where kind='Manufacturer' and name=$1 and not archived for share",
            [maker],
          )
        ).rowCount
      )
        fail(400, "Choose an active manufacturer");
      const args = [
        kind,
        name,
        email,
        notes,
        maker,
        archived,
        JSON.stringify(fields),
      ];
      const result = id
        ? await tx.query(
            "update stock_catalog set email=$3,notes=$4,maker=$5,archived=$6,fields=$7,version=version+1 where id=$8 and version=$9 and kind=$1 and name=$2 returning id,version",
            [...args, id, version],
          )
        : await tx.query(
            "insert into stock_catalog(kind,name,email,notes,maker,archived,fields) values($1,$2,$3,$4,$5,$6,$7) returning id,version",
            args,
          );
      if (!result.rowCount) fail(409, "Catalog changed. Refresh and retry.");
      await audit(
        tx,
        "stock_catalog",
        result.rows[0].id,
        req.user.id,
        id ? "Updated" : "Created",
        { kind, name, archived },
      );
      return result.rows[0];
    });
  });
}

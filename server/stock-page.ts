import type { FastifyInstance, FastifyRequest } from "fastify";
import { Readable } from "node:stream";
import type { Pool } from "pg";
import { z } from "zod";
import { fail, transaction } from "./db.js";

const fields = [
  "tag",
  "name",
  "kind",
  "model",
  "serial",
  "category",
  "location",
  "status",
  "assigned_name",
  "quantity",
  "available",
  "next_audit",
] as const;
const params = z.strictObject({
  page: z.coerce.number().int().min(1).max(20000000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(256).default(""),
  service: z
    .enum([
      "",
      "Unclassified",
      "In service",
      "Spare",
      "Out of service",
      "Archived",
      "Legal Hold",
      "Managed",
      "Missing",
    ])
    .optional(),
  owner: z.coerce.number().int().positive().max(2147483647).optional(),
  kind: z
    .enum(["", "Hardware", "License", "Accessory", "Component", "Consumable"])
    .optional(),
  status: z
    .enum(["", "Ready", "Pending", "Retired", "Repair", "Deployed"])
    .optional(),
  sort: z.enum([...fields, "updated_at"]).default("updated_at"),
  asc: z.enum(["0", "1"]).default("0"),
  lang: z.enum(["en", "zh"]).default("en"),
});
function scope(req: FastifyRequest, sql: string) {
  const { service, owner, kind, status, q, sort, page, asc, size, lang } =
    params.parse(req.query);
  const who = req.user.role === "requester" ? req.user.id : null;
  if (who && service) fail(403, "Staff only");
  if (who && owner && owner !== who) fail(403, "Cannot search other users");
  const clause = ` AND ($3::text IS NULL OR a.kind=$3) AND ($4::text IS NULL OR a.status=$4) AND
 ($5::integer IS NULL OR a.assigned_to=$5 OR EXISTS(SELECT 1 FROM allocations l WHERE l.asset_id=a.id AND l.user_id=$5))
 AND ($7='' OR a.service_state=$7 OR ($7='Legal Hold' AND a.legal_hold) OR coalesce(h.presence,a.details->>'intune.presence')=$7)
 AND ($6='' OR strpos(lower(concat_ws(' ',a.tag,a.name,a.serial,a.model,a.category,a.location,a.kind,a.status,u.name,case when $1::int is null then q.asset_tag end,case when $1::int is null then q.site end)),lower($6))>0)`;
  const dir = asc === "1" ? "asc" : "desc";
  return {
    base: sql + clause,
    order:
      ' ORDER BY "' +
      sort +
      '" ' +
      dir +
      (sort === "updated_at" ? "" : " NULLS LAST") +
      ",a.id " +
      dir,
    values: [
      who,
      null,
      kind || null,
      status || null,
      owner || null,
      q,
      service || "",
    ],
    page,
    size,
    lang,
  };
}
function csv(row: unknown[]) {
  return (
    row
      .map((value) => {
        const raw = String(value ?? "");
        return (
          '"' +
          (/^\s*[=+@-]/.test(raw) ? "'" : "") +
          raw.replaceAll('"', '""') +
          '"'
        );
      })
      .join(",") + "\r\n"
  );
}
async function* snapshot(db: Pool, view: ReturnType<typeof scope>) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN READ ONLY");

    await tx.query(
      "DECLARE inventory_csv NO SCROLL CURSOR FOR " + view.base + view.order,
      view.values,
    );
    yield (
      "\ufeff" +
      csv(
        view.lang === "zh"
          ? [
              "資產編號",
              "名稱",
              "類別",
              "型號",
              "序號",
              "分類",
              "位置",
              "狀態",
              "配發對象",
              "數量",
              "可用數量",
              "下次盤點",
            ]
          : [...fields],
      )
    );
    for (;;) {
      const page = await tx.query("FETCH FORWARD 500 FROM inventory_csv");
      if (!page.rowCount) break;
      yield page.rows.map((row) => csv(fields.map((k) => row[k]))).join("");
    }
  } finally {
    try {
      await tx.query("ROLLBACK");
    } finally {
      tx.release();
    }
  }
}
export function pageRoutes(app: FastifyInstance, db: Pool, sql: string) {
  app.get("/api/assets/totals", async (req) => {
    const who = req.user.role === "requester" ? req.user.id : null;
    const result = await db.query(
      "select kind,count(*)::int as total from assets a where ($1::int is null or a.assigned_to=$1 or exists(select 1 from allocations l where l.asset_id=a.id and l.user_id=$1)) group by kind",
      [who],
    );
    return Object.fromEntries(result.rows.map((r) => [r.kind, r.total]));
  });
  app.get("/api/assets/page", async (req) => {
    const { base, order, values, page, size } = scope(req, sql);
    return transaction(db, async (tx) => {
      await tx.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const total = (
        await tx.query(
          "select count(*)::int as total from (" + base + ") listed",
          values,
        )
      ).rows[0].total;
      const items = (
        await tx.query(base + order + " limit $8 offset $9", [
          ...values,
          size,
          (page - 1) * size,
        ])
      ).rows;
      return { total, items };
    });
  });
  app.get("/api/assets/export", async (req, reply) => {
    const view = scope(req, sql);
    return reply
      .type("text/csv;charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="assets.csv"')
      .send(
        Readable.from(snapshot(db, view), {
          signal: AbortSignal.timeout(120000),
          highWaterMark: 1,
        }),
      );
  });
}

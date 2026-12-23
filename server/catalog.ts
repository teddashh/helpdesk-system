import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { access, allow } from "./portal.js";
import { audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";
import { openTicket } from "./tickets.js";

const field = z
  .strictObject({
    title: z.string().trim().min(1).max(100),
    kind: z.enum(["text", "textarea", "date", "select", "email"]),
    required: z.boolean(),
    choices: z.array(z.string().trim().min(1).max(100)).max(50),
  })
  .refine(
    (f) =>
      f.kind === "select"
        ? f.choices.length > 0 && new Set(f.choices).size === f.choices.length
        : f.choices.length === 0,
    "Supply distinct options for dropdowns only",
  );
const service = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1000),
  published: z.boolean(),
  fields: z
    .array(field)
    .min(1)
    .max(16)
    .refine(
      (list) => new Set(list.map((f) => f.title)).size === list.length,
      "Labels must be unique",
    ),
});
const version = z.number().int().positive();
const submission = z.strictObject({
  version,
  answers: z.array(z.string().trim().max(2000)).max(16),
});
function validate(row: z.infer<typeof field>, value: string) {
  if (!value && !row.required) return;
  if (
    !value ||
    (row.kind === "select" && !row.choices.includes(value)) ||
    (row.kind === "date" && !z.iso.date().safeParse(value).success) ||
    (row.kind === "email" && !z.email().safeParse(value).success)
  )
    fail(400, "Invalid answer for " + row.title);
}
export function catalogRoutes(app: FastifyInstance, db: Pool) {
  app.get(
    "/api/portal/catalog",
    async (req) =>
      (
        await db.query(
          "select * from portal_catalog where published or $1 order by name",
          [(await access(db, req)).catalog],
        )
      ).rows,
  );
  for (const method of ["POST", "PUT"] as const)
    app.route({
      method,
      url: "/api/portal/catalog" + (method === "PUT" ? "/:id" : ""),
      handler: async (req) =>
        transaction(db, async (tx) => {
          await allow(tx, req, "catalog");
          const input =
            method === "POST"
              ? service.parse(req.body)
              : service.extend({ version }).parse(req.body);
          const params = [
            input.name,
            input.description,
            input.published,
            JSON.stringify(input.fields),
          ];
          const result =
            "version" in input
              ? await tx.query(
                  "update portal_catalog set name=$1,description=$2,published=$3,fields=$4,version=version+1 where id=$5 and version=$6 returning id,version",
                  [...params, idParam(req), input.version],
                )
              : await tx.query(
                  "insert into portal_catalog(name,description,published,fields) values($1,$2,$3,$4) returning id,version",
                  params,
                );
          if (!result.rowCount) fail(409, "Service changed. Reopen the form.");
          await audit(
            tx,
            "service",
            result.rows[0].id,
            req.user.id,
            method,
            input,
          );
          return result.rows[0];
        }),
    });
  app.post("/api/portal/catalog/:id/submit", async (req) => {
    const { version, answers } = submission.parse(req.body);
    const {
      rows: [row],
    } = await db.query(
      "select * from portal_catalog where id=$1 and published and version=$2",
      [idParam(req), version],
    );
    if (!row) fail(409, "This form changed. Reopen the service.");
    const { fields, name } = service.parse({
      name: row.name,
      description: row.description,
      published: row.published,
      fields: row.fields,
    });
    if (answers.length !== fields.length)
      fail(400, "Answer count does not match");
    const body = fields
      .map((f, i) => {
        validate(f, answers[i]);
        return f.title + " — " + (answers[i] || "—");
      })
      .join("\n");
    return {
      ticket_id: await openTicket(db, req.user.id, {
        subject: name,
        body,
        category: name,
      }),
    };
  });
}

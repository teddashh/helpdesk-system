import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { access, allow } from "./portal.js";
import { audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";
import { uploads } from "./attachments.js";
import { createTicket } from "./tickets.js";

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
  external: z.boolean().default(false),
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
          const external = input.published && input.external;
          const publish =
            req.deskId !== 1 &&
            req.desk.template === "support" &&
            req.user.role === "admin";
          if (input.external && !publish)
            fail(
              403,
              "External forms require a customer support administrator",
            );
          if (
            "version" in input &&
            !publish &&
            (
              await tx.query(
                "select external from portal_catalog where id=$1 for update",
                [idParam(req)],
              )
            ).rows[0]?.external
          )
            fail(403, "Only an administrator can edit an external form");
          const params = [
            input.name,
            input.description,
            input.published,
            JSON.stringify(input.fields),
            external,
          ];
          const result =
            "version" in input
              ? await tx.query(
                  "update portal_catalog set name=$1,description=$2,published=$3,fields=$4,external=$5,version=version+1 where id=$6 and version=$7 returning id,version",
                  [...params, idParam(req), input.version],
                )
              : await tx.query(
                  "insert into portal_catalog(name,description,published,fields,external) values($1,$2,$3,$4,$5) returning id,version",
                  params,
                );
          if (!result.rowCount) fail(409, "Service changed. Reopen the form.");
          await audit(tx, "service", result.rows[0].id, req.user.id, method, {
            ...input,
            external,
          });
          return result.rows[0];
        }),
    });
  app.post("/api/portal/catalog/:id/submit", async (req) => {
    return {
      ticket_id: await submitForm(
        db,
        req.user.id,
        idParam(req),
        req.body,
        false,
      ),
    };
  });
}
const externalSubmission = submission.extend({ files: uploads.files });
export function submitForm(
  db: Pool,
  actor: number,
  formId: number,
  input: unknown,
  external: boolean,
) {
  const data = external
    ? externalSubmission.parse(input)
    : submission.parse(input);
  const { version, answers } = data;
  return transaction(db, async (tx) => {
    const {
      rows: [row],
    } = await tx.query(
      "select * from portal_catalog where id=$1 and published and version=$2 and (not $3 or external) for share",
      [formId, version, external],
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
    return createTicket(tx, actor, {
      subject: name,
      body,
      category: name,
      files: "files" in data ? data.files : undefined,
    });
  });
}

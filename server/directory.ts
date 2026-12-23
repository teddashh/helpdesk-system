import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { access, allow } from "./portal.js";
import { staff, audit, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";

const id = z.number().int().positive().max(2147483647);
const shape = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^/]+$/),
  kind: z.enum(["Company", "Department", "Location"]),
  parent_id: id.nullable(),
});
const membership = z.strictObject({
  department_id: id.nullable(),
  location_id: id.nullable(),
  version: z.number().int().nonnegative(),
});
async function lock(tx: PoolClient, req: FastifyRequest) {
  await tx.query("select pg_advisory_xact_lock(739411)");
  await allow(tx, req, "directory");
}
export function directoryRoutes(app: FastifyInstance, db: Pool) {
  const path = "/api/portal/organization";
  app.get(path, async (req) => {
    staff(req);
    const canManage = (await access(db, req)).directory;
    const nodes = (
      await db.query("select * from organization_tree order by path")
    ).rows;
    const members = canManage
      ? (await db.query("select * from organization_members")).rows
      : [];
    return { nodes, members };
  });
  for (const method of ["POST", "PUT"] as const)
    app.route({
      method,
      url: path + (method === "PUT" ? "/:id" : ""),
      handler: async (req) =>
        transaction(db, async (tx) => {
          await lock(tx, req);
          const input =
            method === "POST"
              ? shape.parse(req.body)
              : shape.extend({ version: id }).parse(req.body);
          const item = method === "PUT" ? idParam(req) : null;
          const { name, kind, parent_id } = input;
          if ((kind === "Company") !== (parent_id === null))
            fail(400, "Place departments and locations under a company");
          if (parent_id !== null) {
            const parent = (
              await tx.query("select * from organization_tree where id=$1", [
                parent_id,
              ])
            ).rows[0];
            if (!parent) fail(400, "Unknown parent");
            if (item && parent.ancestry.includes(item))
              fail(409, "Circular organization");
            if (parent.kind === "Location" && kind !== "Location")
              fail(400, "Locations can contain locations only");
          }
          const result =
            "version" in input
              ? await tx.query(
                  "update organization_nodes set name=$1,parent_id=$2,version=version+1 where id=$3 and kind=$4 and version=$5 returning id,version",
                  [name, parent_id, item, kind, input.version],
                )
              : await tx.query(
                  "insert into organization_nodes(name,parent_id,kind) values($1,$2,$3) returning id,version",
                  [name, parent_id, kind],
                );
          if (!result.rowCount)
            fail(409, "Organization changed. Reopen the editor.");
          if (
            (
              await tx.query(
                "select 1 from organization_tree where cardinality(ancestry)>12 or length(path)>256 limit 1",
              )
            ).rowCount
          )
            fail(400, "Use at most twelve levels and 256 characters per path");
          if (
            item &&
            (
              await tx.query(
                "select 1 from organization_members m join organization_tree d on d.id=m.department_id join organization_tree l on l.id=m.location_id where l.ancestry[1]<>d.ancestry[1] limit 1",
              )
            ).rowCount
          )
            fail(409, "Reassign employees before moving this node");
          await audit(
            tx,
            "organization",
            result.rows[0].id,
            req.user.id,
            method,
            input,
          );
          return result.rows[0];
        }),
    });
  app.delete(path + "/:id", async (req) =>
    transaction(db, async (tx) => {
      await lock(tx, req);
      const result = await tx.query(
        "delete from organization_nodes where id=$1 and not exists(select 1 from organization_nodes where parent_id=$1) and not exists(select 1 from organization_members where department_id=$1 or location_id=$1) returning *",
        [idParam(req)],
      );
      if (!result.rowCount)
        fail(409, "Select an empty node without assigned users");
      await audit(
        tx,
        "organization",
        idParam(req),
        req.user.id,
        "Deleted",
        result.rows[0],
      );
      return { id: idParam(req) };
    }),
  );
  app.put(path + "/member/:id", async (req) =>
    transaction(db, async (tx) => {
      await lock(tx, req);
      const user = idParam(req);
      const { department_id, location_id, version } = membership.parse(
        req.body,
      );
      const {
        rows: [row],
      } = await tx.query(
        `select u.id,coalesce(m.version,0) version,d.ancestry[1] department,l.ancestry[1] location
 from users u left join organization_members m on m.user_id=u.id
 left join organization_tree d on d.id=$2 and d.kind='Department'
 left join organization_tree l on l.id=$3 and l.kind='Location'
 where u.id=$1`,
        [user, department_id, location_id],
      );
      if (
        !row ||
        (department_id && !row.department) ||
        (location_id && !row.location)
      )
        fail(400, "Invalid membership");
      if (row.department && row.location && row.department !== row.location)
        fail(400, "Choose a location in the same company");
      if (row.version !== version)
        fail(409, "Assignment changed. Reopen the editor.");
      await tx.query(
        "insert into organization_members(user_id,department_id,location_id) values($1,$2,$3) on conflict(user_id) do update set department_id=excluded.department_id,location_id=excluded.location_id,version=organization_members.version+1",
        [user, department_id, location_id],
      );
      await audit(tx, "user", user, req.user.id, "Organization assignment", {
        department_id,
        location_id,
      });
      return { version: version + 1 };
    }),
  );
}

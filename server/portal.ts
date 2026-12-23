import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { admin, idParam, audit } from "./auth.js";
import { transaction, fail } from "./db.js";

const privileges = z.strictObject({
  catalog: z.boolean(),
  approval: z.boolean(),
  directory: z.boolean(),
  knowledge: z.boolean(),
  feedback: z.boolean(),
});
type Privilege = keyof z.infer<typeof privileges>;
const employee = {
  catalog: false,
  approval: false,
  directory: false,
  knowledge: false,
  feedback: false,
};
const defaults = { ...employee, knowledge: true };
const all = {
  catalog: true,
  approval: true,
  directory: true,
  knowledge: true,
  feedback: true,
};
const grantChange = z.strictObject({
  version: z.number().int().nonnegative(),
  grants: privileges,
});
export async function access(db: Pool | PoolClient, req: FastifyRequest) {
  const {
    rows: [row],
  } = await db.query(
    `select u.role,g.version,g.grants from users u left join portal_grants g on g.user_id=u.id where u.id=$1 and u.active`,
    [req.user.id],
  );
  if (!row || row.role !== req.user.role) fail(403, "Account changed");
  const grants =
    row.role === "admin"
      ? all
      : row.role === "agent"
        ? privileges.parse(row.grants ?? defaults)
        : employee;
  return { ...grants, version: row.version ?? 0 };
}
export async function allow(
  db: Pool | PoolClient,
  req: FastifyRequest,
  key: Privilege,
) {
  if (!(await access(db, req))[key]) fail(403, "Permission required");
}
export function portalRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/portal/access", (req) => access(db, req));
  app.get("/api/portal/permissions", async (req) => {
    admin(req);
    return (
      await db.query(
        `select u.id,u.name,u.email,coalesce(g.version,0) as version,coalesce(g.grants,$1::jsonb) grants from users u left join portal_grants g on g.user_id=u.id where role='agent' and active order by u.name,u.id`,
        [defaults],
      )
    ).rows;
  });
  app.put("/api/portal/permissions/:id", async (req) => {
    admin(req);
    const target = idParam(req);
    const { version, grants } = grantChange.parse(req.body);
    return transaction(db, async (tx) => {
      await tx.query("select pg_advisory_xact_lock(739401)");
      await access(tx, req);
      const current = (
        await tx.query(
          "select coalesce(g.version,0) as version from users u left join portal_grants g on g.user_id=u.id where u.id=$1 and role='agent' and active for update of u",
          [target],
        )
      ).rows[0];
      if (!current) fail(400, "Select an active agent");
      if (current.version !== version)
        fail(409, "Permissions changed. Reopen this page.");
      await tx.query(
        "insert into portal_grants(user_id,grants) values ($1,$2) on conflict(user_id) do update set grants=excluded.grants,version=portal_grants.version+1",
        [target, grants],
      );
      await audit(
        tx,
        "user",
        target,
        req.user.id,
        "Portal permissions",
        grants,
      );
      return { version: version + 1 };
    });
  });
}

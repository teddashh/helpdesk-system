import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { fail, transaction } from "./db.js";
const role = z.enum(["admin", "agent", "requester"]);
export type User = {
  id: number;
  name: string;
  email: string;
  role: z.infer<typeof role>;
  active: boolean;
  version: number;
};
declare module "fastify" {
  interface FastifyRequest {
    user: User;
  }
}
const email = z.string().email().max(254).toLowerCase();
const password = z.string().min(12).max(256);
const name = z.string().trim().min(1).max(150);
const account = z.strictObject({ email, name, password, role });
const edit = account
  .omit({ email: true })
  .extend({ active: z.boolean() })
  .partial()
  .extend({ version: z.number().int().positive() });
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
function derive(value: string, salt = randomBytes(16).toString("hex")) {
  return new Promise<string>((resolve, reject) =>
    scrypt(
      value,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, key) =>
        err ? reject(err) : resolve(salt + "." + key.toString("hex")),
    ),
  );
}
async function valid(value: string, stored: string | null) {
  const actual = await derive(value, stored?.split(".")[0]);
  return (
    !!stored &&
    stored.length === actual.length &&
    timingSafeEqual(Buffer.from(stored), Buffer.from(actual))
  );
}
export const idParam = (req: FastifyRequest) =>
  z
    .object({ id: z.coerce.number().int().positive().max(2147483647) })
    .parse(req.params).id;
export function staff(req: FastifyRequest) {
  if (req.user.role === "requester") fail(403, "Staff access required");
}
export function admin(req: FastifyRequest) {
  if (req.user.role !== "admin") fail(403, "Administrator access required");
}
export async function audit(
  tx: PoolClient,
  entity: string,
  id: number,
  actor: number | null,
  action: string,
  data: unknown = {},
) {
  await tx.query(
    "insert into history(entity,entity_id,actor,action,data) values ($1,$2,$3,$4,$5)",
    [entity, id, actor, action, data],
  );
}
export async function bootstrap(
  db: Pool,
  first: { email: string; password: string },
) {
  await transaction(db, async (tx) => {
    await tx.query("select pg_advisory_xact_lock(739401)");
    if (
      !(
        await tx.query(
          "select 1 from users where role='admin' and active and password is not null",
        )
      ).rowCount
    )
      await tx.query(
        "insert into users(name,email,role,password) values ('Administrator',$1,'admin',$2)",
        [
          email.parse(first.email),
          await derive(password.parse(first.password)),
        ],
      );
  });
}
export async function issueSession(
  tx: PoolClient | Pool,
  id: number,
  verifiedPassword?: string,
) {
  const sid = randomBytes(32).toString("hex");
  const result = await tx.query(
    "insert into sessions(token,user_id,expires) select $1,id,now()+interval '12 hours' from users where id=$2 and password is not distinct from $3 and active",
    [digest(sid), id, verifiedPassword],
  );
  if (!result.rowCount) fail(401, "Please sign in again");
  return sid;
}
async function lockAdmin(tx: PoolClient, req: FastifyRequest) {
  await tx.query("select pg_advisory_xact_lock(739401)");
  const actor = await tx.query(
    "select 1 from users u join sessions s on s.user_id=u.id where u.id=$1 and u.active and u.role='admin' and (u.password is not null or exists(select 1 from directory_links d where d.user_id=u.id and d.sso)) and s.token=$2 and s.expires>now() for update of u",
    [req.user.id, digest(req.cookies.sid!)],
  );
  if (!actor.rowCount) fail(403, "Administrator access revoked");
}
export function authRoutes(app: FastifyInstance, db: Pool, tenant?: string) {
  const fields = "id,name,email,role,active,version";
  app.decorateRequest("user");
  app.addHook("onRequest", async (req, reply) => {
    const path = req.routeOptions.url;
    if (!path?.startsWith("/api/")) return;
    reply.header("Cache-Control", "no-store");
    if (!["GET", "HEAD"].includes(req.method)) {
      const origin = req.headers.origin;
      if (
        req.headers["sec-fetch-site"] === "cross-site" ||
        (origin &&
          origin !==
            (process.env.PUBLIC_URL || req.protocol + "://" + req.host))
      )
        fail(403, "Unexpected origin");
    }
    if (path === "/api/login") return;
    const {
      rows: [user],
    } = await db.query<User>(
      "select " +
        fields +
        `,coalesce(d.sso,false) as sso from users join sessions on users.id=sessions.user_id
          left join directory_links d on d.user_id=users.id
          where active and expires>now() and token=$1 and (d.sso is not true or d.tenant=$2)`,
      [digest(req.cookies.sid || ""), tenant],
    );
    if (!user) fail(401, "Sign in required");
    await app.desks.identify(req, user);
    const workspace = req.headers["x-workspace-user"];
    if (
      workspace !== undefined &&
      workspace !==
        user.id +
          ":" +
          req.user.role +
          (req.deskId === 1 ? "" : ":" + req.deskId)
    )
      fail(401, "Account changed. Reload this workspace.");
  });
  // The body may arrive long after the headers. Recheck both the session
  // and the workspace authorization before accepting any write.
  app.addHook("preValidation", async (req) => {
    if (!req.user || !req.desk || ["GET", "HEAD"].includes(req.method)) return;
    const ok = await db.query(
      `select from users u join sessions s on u.id=s.user_id
      join service_desks d on d.id=$3
      left join desk_members m on m.desk_id=d.id and m.user_id=u.id
      left join directory_links l on l.user_id=u.id
      where u.id=$1 and s.token=$2 and u.active and s.expires>now()
        and (l.sso is not true or l.tenant=$4)
        and (case when d.id=1 then u.role else m.role end)=$5
        and (u.role='admin')=$6 and d.version=$7`,
      [
        req.user.id,
        digest(req.cookies.sid || ""),
        req.deskId,
        tenant,
        req.user.role,
        req.manage,
        req.desk.version,
      ],
    );
    if (!ok.rowCount)
      fail(403, "Workspace access changed. Reload before continuing.");
  });
  app.post(
    "/api/login",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const data = z
        .strictObject({ email, password: z.string().max(256) })
        .parse(req.body);
      const {
        rows: [record],
      } = await db.query<User & { password: string | null }>(
        "select " + fields + ",password from users where email=$1 and active",
        [data.email],
      );
      if (!(await valid(data.password, record?.password)))
        fail(401, "Invalid credentials");
      const result = await app.desks.identify(req, {
        id: record.id,
        name: record.name,
        email: record.email,
        role: record.role,
        active: record.active,
        version: record.version,
      });
      const sid = await issueSession(db, record.id, record.password!);
      reply.setCookie("sid", sid, {
        path: "/",
        httpOnly: true,
        secure:
          process.env.PUBLIC_URL?.startsWith("https:") ||
          req.protocol === "https",
        sameSite: "lax",
        maxAge: 43200,
      });
      return result;
    },
  );
  app.get("/api/me", async (req) => ({
    ...req.user,
    desk: req.desk,
    manage: req.manage,
  }));
  app.post("/api/logout", async (req, reply) => {
    await db.query("delete from sessions where token=$1", [
      digest(req.cookies.sid!),
    ]);
    reply.clearCookie("sid", { path: "/" });
    return { ok: true };
  });
  app.post("/api/password", async (req) => {
    const body = z
      .strictObject({ current: z.string().max(256), password })
      .parse(req.body);
    await transaction(db, async (tx) => {
      const row = (
        await tx.query("select password from users where id=$1 for update", [
          req.user.id,
        ])
      ).rows[0];
      if (!(await valid(body.current, row.password)))
        fail(400, "Current password is incorrect");
      await tx.query(
        "update users set password=$1,version=version+1 where id=$2",
        [await derive(body.password), req.user.id],
      );
      await tx.query("delete from sessions where user_id=$1 and token<>$2", [
        req.user.id,
        digest(req.cookies.sid!),
      ]);
      await audit(tx, "user", req.user.id, req.user.id, "Password changed");
    });
    return { ok: true };
  });
  app.get("/api/users/options", async (req) => {
    staff(req);
    const {
      pin,
      q,
      custody,
      staff: agents,
    } = z
      .strictObject({
        pin: z.coerce.number().int().positive().max(2147483647).optional(),
        q: z.string().trim().max(254).default(""),
        custody: z.enum(["true", "false"]).default("false"),
        staff: z.enum(["true", "false"]).default("false"),
      })
      .parse(req.query);
    return (
      await req.store.query(
        "select id,name,email from users where (active or ($4 and inventory_person and not $1)) and (not $1 or role<>'requester') and (id=$2 or $3='' or strpos(lower(name||' '||email),lower($3))>0) order by (id=$2) desc,name,id limit 50",
        [agents === "true", pin, q, custody === "true"],
      )
    ).rows;
  });
  app.get("/api/users", async (req) => {
    staff(req);
    return (
      await req.store.query(
        "select " +
          fields +
          `,coalesce(d.sso,false) as sso,inventory_person,inventory_profile,
            coalesce(c.hardware,0)::int hardware,coalesce(c.licenses,0)::int licenses,
            ($1 and users.active and users.role='requester' and users.password is null and d.sso is not true) as can_link
            from users left join directory_links d on d.user_id=users.id
            left join (select l.user_id,sum(l.quantity) filter(where a.kind='Hardware') hardware,sum(l.quantity) filter(where a.kind='License') licenses from allocations l join assets a on a.id=l.asset_id group by l.user_id)c on c.user_id=users.id order by name`,
        [req.deskId === 1 && !!tenant && req.user.role === "admin"],
      )
    ).rows;
  });
  if (tenant)
    app.post("/api/users/:id/entra", async (req) => {
      admin(req);
      const id = idParam(req);
      const data = z
        .strictObject({
          objectId: z.guid().toLowerCase(),
          email,
          version: z.number().int().positive(),
        })
        .parse(req.body);
      return transaction(db, async (tx) => {
        await lockAdmin(tx, req);
        const user = await tx.query(
          `update users set version=version+1 where id=$1 and version=$2 and active and role='requester'
          and password is null and lower(email)=$3 returning id`,
          [id, data.version, data.email],
        );
        if (!user.rowCount)
          fail(409, "Check the requester email and reopen this account");
        const linked = await tx.query(
          `insert into directory_links(tenant,external_id,user_id,managed,sso) values($1,$2,$3,false,true)
        on conflict(user_id) do update set sso=true where directory_links.tenant=excluded.tenant
        and directory_links.external_id=excluded.external_id and not directory_links.sso`,
          [tenant, data.objectId, id],
        );
        if (!linked.rowCount) fail(409, "Directory identity already linked");
        await tx.query("delete from sessions where user_id=$1", [id]);
        await audit(
          tx,
          "user",
          id,
          req.user.id,
          "Linked Microsoft Entra identity",
          { tenant, objectId: data.objectId },
        );
        return { ok: true };
      });
    });
  app.post("/api/users", async (req) => {
    admin(req);
    const input = account.parse(req.body);
    return transaction(db, async (tx) => {
      await lockAdmin(tx, req);
      const row = (
        await tx.query(
          "insert into users(name,email,password,role) values ($1,$2,$3,$4) returning " +
            fields,
          [input.name, input.email, await derive(input.password), input.role],
        )
      ).rows[0];
      await audit(tx, "user", row.id, req.user.id, "Created", {
        role: input.role,
      });
      return row;
    });
  });
  app.patch("/api/users/:id", async (req) => {
    admin(req);
    const data = edit.parse(req.body),
      id = idParam(req);
    if (
      id === req.user.id &&
      (data.active === false || (data.role && data.role !== "admin"))
    )
      fail(409, "Cannot remove your own admin access");
    return transaction(db, async (tx) => {
      await lockAdmin(tx, req);
      if (
        data.password &&
        (
          await tx.query(
            "select 1 from directory_links where user_id=$1 and sso",
            [id],
          )
        ).rowCount
      )
        fail(409, "Microsoft manages this password");
      const row = (
        await tx.query(
          "update users set name=coalesce($1,name),role=coalesce($2,role),active=coalesce($3,active),password=coalesce($4,password),version=version+1 where id=$5 and version=$6 returning " +
            fields,
          [
            data.name,
            data.role,
            data.active,
            data.password ? await derive(data.password) : null,
            id,
            data.version,
          ],
        )
      ).rows[0];
      if (!row) fail(409, "Account changed. Reopen before editing.");
      if (
        !(
          await tx.query(
            "select 1 from users where role='admin' and active and password is not null limit 1",
          )
        ).rowCount
      )
        fail(409, "Keep an active local administrator");
      await tx.query("delete from sessions where user_id=$1", [id]);
      await audit(tx, "user", id, req.user.id, "Updated", {
        fields: Object.keys(data),
      });
      return row;
    });
  });
}

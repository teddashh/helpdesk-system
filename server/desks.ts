import { portalOrigin, publicSupport } from "./external.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { Pool, type PoolClient } from "pg";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit, idParam, type User } from "./auth.js";
import { fail, transaction, installSchema } from "./db.js";
import { templates, deskTemplates } from "./templates.js";

const settings = z.strictObject({
  name: z.string().trim().min(1).max(80),
  prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/),
  inventory: z.boolean(),
  knowledge: z.boolean(),
  categories: z
    .array(z.string().trim().min(1).max(120))
    .max(50)
    .refine(
      (xs) => new Set(xs.map((x) => x.toLowerCase())).size === xs.length,
      "Use unique categories",
    ),
  mail: z.email().max(254).toLowerCase().nullable(),
});
const version = z.number().int().positive();
const locale = z.enum(["en", "zh-TW"]).default("en");
const create = settings.extend({
  template: z.enum(Object.keys(templates) as (keyof typeof templates)[]),
  locale,
});
const member = z.strictObject({
  version,
  email: z.email().toLowerCase(),
  role: z.enum(["admin", "agent", "requester"]).nullable(),
});
export type Desk = z.infer<typeof settings> & {
  id: number;
  version: number;
  template: string;
};
type Stored = Desk & { namespace: string | null };
declare module "fastify" {
  interface FastifyRequest {
    deskId: number;
    desk: Desk;
    manage: boolean;
    store: Pool;
  }
  interface FastifyInstance {
    desks: DeskRegistry;
  }
}

const selected = new WeakMap<IncomingMessage, number>();
export function rewriteDeskUrl(req: IncomingMessage) {
  const path = req.url || "/";
  const match = path.match(/^\/d\/([1-9]\d{0,8})(\/api\/.*)$/);
  if (!match) return path;
  selected.set(req, Number(match[1]));
  return match[2];
}
function view(d: Stored): Desk {
  return {
    id: d.id,
    name: d.name,
    prefix: d.prefix,
    template: d.template,
    inventory: d.inventory,
    knowledge: d.knowledge,
    categories:
      d.categories ??
      (process.env.TICKET_CATEGORIES || "").split("|").filter(Boolean),
    mail: d.id === 1 ? process.env.INBOUND_ADDRESS || null : d.mail,
    version: d.version,
  };
}
export class DeskRegistry {
  private pools = new Map<string, Pool>();
  private request = new AsyncLocalStorage<Pool>();
  readonly scoped: Pool;
  constructor(readonly root: Pool) {
    // All existing handlers take a Pool. Resolve it at call time, never from mutable global state.
    this.scoped = new Proxy(root, {
      get: (_, key) => {
        const db = this.request.getStore();
        if (!db) throw new Error("Missing service desk scope");
        const value = Reflect.get(db, key);
        return typeof value === "function" ? value.bind(db) : value;
      },
    });
  }
  pool(d: Stored) {
    if (d.id === 1) return this.root;
    const ns = d.namespace;
    if (!ns || !/^service_[a-f0-9]{32}$/.test(ns))
      throw new Error("Invalid service namespace");
    let db = this.pools.get(ns);
    if (!db) {
      const cfg = this.root.options;
      db = new Pool({
        ...cfg,
        password: cfg.password,
        max: 3,
        min: 0,
        idleTimeoutMillis: 7000,
        connectionTimeoutMillis: 5000,
        onConnect: async (client) => {
          await cfg.onConnect?.(client);
          await client.query("select set_config('search_path',$1,false)", [ns]);
          if (
            (await client.query("select current_schema() as name")).rows[0]
              .name !== ns
          )
            throw new Error("Service namespace unavailable");
        },
      });
      db.on("error", () => console.error("Workspace connection interrupted"));
      this.pools.set(ns, db);
    }
    return db;
  }
  async close() {
    await Promise.all([...this.pools.values()].map((db) => db.end()));
  }
  async resolve(id: number) {
    const row = (
      await this.root.query<Stored>(
        "select * from service_desks where id=$1 and id>1",
        [id],
      )
    ).rows[0];
    if (!row) fail(404, "Unknown workspace");
    return {
      db: this.pool(row),
      mail: row.mail,
      template: row.template,
      knowledge: row.knowledge,
      name: row.name,
      prefix: row.prefix,
    };
  }
  async all() {
    const { rows } = await this.root.query<Stored>(
      "select * from service_desks order by id",
    );
    return rows.map((row) => ({ desk: view(row), db: this.pool(row) }));
  }
  async identify(req: FastifyRequest, user: User) {
    const [d] = (
      await this.root.query<Stored & { member: User["role"] | null }>(
        `select d.*,m.role member from service_desks d left join desk_members m on m.desk_id=d.id and m.user_id=$1 where d.id=$2`,
        [user.id, req.deskId],
      )
    ).rows;
    if (!d || (d.id !== 1 && !d.member))
      fail(403, "This account cannot access that workspace");
    req.desk = view(d);
    req.manage = user.role === "admin";
    req.store = this.pool(d);
    req.user = { ...user, role: d.member ?? user.role };
    return { ...req.user, desk: req.desk, manage: req.manage };
  }
  bind(app: FastifyInstance) {
    app.decorate<DeskRegistry>("desks", this);
    app.decorateRequest("deskId", 1);
    app.decorateRequest("manage", false);
    app.decorateRequest("store");
    app.decorateRequest("desk");
    app.addHook("onRequest", (req, _res, next) => {
      req.deskId = selected.get(req.raw) ?? 1;
      next();
    });
    app.addHook("preHandler", (req, _rep, next) => {
      const path = req.routeOptions.url || "";
      if (!path.startsWith("/api/") || path === "/api/login") return next();
      if (!req.desk || !req.store) fail(403, "Workspace required");
      const secondary = req.deskId !== 1;
      if (
        secondary &&
        ((path.startsWith("/api/users") &&
          !["GET", "HEAD"].includes(req.method)) ||
          path.startsWith("/api/admin/teams") ||
          path.startsWith("/api/admin/sync") ||
          path.startsWith("/api/admin/requester-reviews") ||
          path.startsWith("/api/admin/mailbox") ||
          path === "/api/admin/readiness")
      )
        fail(403, "Use the primary workspace");
      if (
        !req.desk.inventory &&
        /^\/api\/(?:assets|reports\/incidents|portal\/(?:equipment|requests|receipts))(?:\/|$)/.test(
          path,
        )
      )
        fail(403, "Inventory disabled");
      if (
        !req.desk.knowledge &&
        /^\/api\/(?:articles|assistant)(?:\/|$)/.test(path)
      )
        fail(403, "Knowledge disabled");
      this.request.run(req.store, next);
    });
    app.addHook("onClose", () => this.close());
  }
}
function manager(req: FastifyRequest) {
  if (!req.manage)
    fail(403, "Workspace management requires a system administrator");
}
async function lock(tx: PoolClient, req: FastifyRequest) {
  await tx.query("select pg_advisory_xact_lock(739401)");
  if (
    !(
      await tx.query(
        "select 1 from users where id=$1 and role='admin' and active for share",
        [req.user.id],
      )
    ).rowCount
  )
    fail(403, "Administrator access revoked");
}
async function existing(tx: PoolClient, req: FastifyRequest, version: number) {
  await lock(tx, req);
  const d = (
    await tx.query<Stored>(
      "select * from service_desks where id=$1 and version=$2 for update",
      [idParam(req), version],
    )
  ).rows[0];
  if (!d) fail(409, "Workspace changed. Reopen it.");
  return d;
}
function checkMail(address: string | null) {
  if (address && address === process.env.INBOUND_ADDRESS?.toLowerCase())
    fail(409, "The primary mailbox is reserved");
}
async function grant(
  tx: PoolClient,
  d: Stored,
  id: number,
  role: User["role"] | null,
) {
  if (!d.namespace) fail(400, "Manage primary accounts in People");
  const schema = d.namespace;
  if (!/^service_[a-f0-9]{32}$/.test(schema))
    throw Error("Invalid service namespace");
  if (
    role &&
    (
      await tx.query(
        `select from ${schema}.users where external_customer and (id=$1 or email=(select email from users where id=$1))`,
        [id],
      )
    ).rowCount
  )
    fail(409, "External customer and staff identities must be separate");
  if (role) {
    await tx.query(
      "insert into desk_members(desk_id,user_id,role) values($1,$2,$3) on conflict(desk_id,user_id) do update set role=excluded.role",
      [d.id, id, role],
    );
    await tx.query(
      `insert into ${schema}.users as local_user(id,email,name,active,role)
 select id,email,name,active,$2 from users where id=$1
 on conflict(id) do update set role=excluded.role,active=excluded.active,name=excluded.name,email=excluded.email,version=local_user.version+1`,
      [id, role],
    );
  } else {
    if (
      !(
        await tx.query(
          "delete from desk_members where desk_id=$1 and user_id=$2",
          [d.id, id],
        )
      ).rowCount
    )
      fail(409, "Membership no longer exists");
    await tx.query(
      `update ${schema}.users set active=false,role='requester',version=version+1 where id=$1`,
      [id],
    );
  }
  if (role !== "agent")
    await tx.query(`delete from ${schema}.portal_grants where user_id=$1`, [
      id,
    ]);
  if (!role || role === "requester") {
    await tx.query(
      `update ${schema}.desk_teams set members=array_remove(members,$1) where $1=any(members)`,
      [id],
    );
    await tx.query(`delete from ${schema}.viewers where viewer=$1`, [id]);
  }
  if (
    !(
      await tx.query(
        "select from desk_members m join users u on u.id=m.user_id where desk_id=$1 and m.role='admin' and u.active limit 1",
        [d.id],
      )
    ).rowCount
  )
    fail(409, "Keep one active workspace administrator");
}
async function installForms(tx: PoolClient, data: z.infer<typeof create>) {
  for (const form of deskTemplates(data.locale)[data.template].forms) {
    await tx.query(
      "insert into portal_catalog(name,description,published,fields) values($1,$2,true,$3)",
      [form.name, form.description, JSON.stringify(form.fields)],
    );
  }
}
// A preset publishes forms, so it can only be applied to an unused primary desk.
async function emptyPrimary(db: Pool | PoolClient) {
  if (process.env.INVENTORY_ORIGIN || process.env.SUPPORT_LIST_URL)
    return false;
  return !(
    await db.query(
      "select 1 where exists(select from tickets) or exists(select from assets) or exists(select from articles) or exists(select from portal_catalog) or exists(select from desk_rules) or exists(select from desk_teams) or exists(select from integrations)",
    )
  ).rowCount;
}
export function deskRoutes(app: FastifyInstance, db: Pool) {
  app.get("/api/desks", async (req) => {
    const language = z.object({ locale }).parse(req.query).locale;
    const rows = await db.query<Stored & { allowed: boolean }>(
      `select d.*,d.id=1 or m.user_id is not null as allowed from service_desks d
 left join desk_members m on m.desk_id=d.id and m.user_id=$1
 where $2 or d.id=1 or m.user_id is not null order by d.id=1 desc,lower(d.name)`,
      [req.user.id, req.manage],
    );
    const canInitialize =
      req.manage &&
      req.deskId === 1 &&
      rows.rows.some((r) => r.id === 1 && r.version === 1) &&
      (await emptyPrimary(db));
    return {
      manage: req.manage,
      current: req.deskId,
      desks: rows.rows.map((row) => ({
        ...view(row),
        canOpen: row.allowed,
        canInitialize: row.id === 1 && canInitialize,
        publicPortal: !!(
          req.manage &&
          row.template === "support" &&
          row.mail &&
          row.mail !== process.env.INBOUND_ADDRESS?.toLowerCase() &&
          publicSupport(row.id) &&
          portalOrigin()
        ),
      })),
      templates: req.manage ? deskTemplates(language) : {},
    };
  });
  app.post("/api/desks", async (req, reply) => {
    manager(req);
    const data = create.parse(req.body);
    checkMail(data.mail);
    const output = await transaction(db, async (tx) => {
      await lock(tx, req);
      const ns = "service_" + randomUUID().replaceAll("-", "");
      const d = (
        await tx.query<Stored>(
          "insert into service_desks(name,prefix,namespace,template,inventory,knowledge,categories,mail) values($1,$2,$3,$4,$5,$6,$7,$8) returning *",
          [
            data.name,
            data.prefix,
            ns,
            data.template,
            data.inventory,
            data.knowledge,
            data.categories,
            data.mail,
          ],
        )
      ).rows[0];
      await tx.query("create schema " + ns);
      const prior = (
        await tx.query("select current_setting('search_path') as path")
      ).rows[0].path;
      await tx.query("select set_config('search_path',$1,true)", [ns]);
      await installSchema(tx);
      await installForms(tx, data);
      await tx.query("select set_config('search_path',$1,true)", [prior]);
      await grant(tx, d, req.user.id, "admin");
      await audit(tx, "desk", d.id, req.user.id, "Created workspace", data);
      return view(d);
    });
    return reply.code(201).send(output);
  });
  app.put("/api/desks/:id/initialize", async (req) => {
    manager(req);
    const data = create.extend({ version }).parse(req.body);
    if (req.deskId !== 1 || idParam(req) !== 1)
      fail(403, "Use the primary workspace");
    return transaction(db, async (tx) => {
      const d = await existing(tx, req, data.version);
      if (d.version !== 1) fail(409, "Workspace already configured");
      await tx.query(
        "lock table tickets,assets,articles,portal_catalog,desk_rules,desk_teams,integrations in share row exclusive mode",
      );
      if (!(await emptyPrimary(tx))) fail(409, "Workspace already in use");
      const saved = (
        await tx.query<Stored>(
          "update service_desks set name=$1,prefix=$2,template=$3,inventory=$4,knowledge=$5,categories=$6,version=version+1 where id=1 returning *",
          [
            data.name,
            data.prefix,
            data.template,
            data.inventory,
            data.knowledge,
            data.categories,
          ],
        )
      ).rows[0];
      await installForms(tx, data);
      await audit(tx, "desk", 1, req.user.id, "Applied service template", {
        template: data.template,
        locale: data.locale,
      });
      return view(saved);
    });
  });
  app.put("/api/desks/:id", async (req) => {
    manager(req);
    const data = settings.extend({ version }).parse(req.body);
    return transaction(db, async (tx) => {
      const d = await existing(tx, req, data.version);
      if (d.id !== 1) checkMail(data.mail);
      if (!data.inventory && d.inventory) {
        if (d.id === 1 && process.env.INVENTORY_ORIGIN)
          fail(409, "Inventory integration is active");
        const assets = d.namespace ? d.namespace + ".assets" : "assets";
        await tx.query("lock table " + assets + " in share mode");
        if ((await tx.query("select from " + assets + " limit 1")).rowCount)
          fail(409, "Inventory contains assets");
      }
      const out = (
        await tx.query<Stored>(
          "update service_desks set name=$1,prefix=$2,inventory=$3,knowledge=$4,categories=$5,mail=$6,version=version+1 where id=$7 returning *",
          [
            data.name,
            data.prefix,
            data.inventory,
            data.knowledge,
            data.categories,
            d.id === 1 ? null : data.mail,
            d.id,
          ],
        )
      ).rows[0];
      await audit(tx, "desk", d.id, req.user.id, "Updated workspace", data);
      return view(out);
    });
  });
  app.get("/api/desks/:id/members", async (req) => {
    manager(req);
    return (
      await db.query(
        "select u.id,u.name,u.email,m.role,u.active from desk_members m join users u on u.id=m.user_id where m.desk_id=$1 order by lower(u.name),u.id",
        [idParam(req)],
      )
    ).rows;
  });
  app.put("/api/desks/:id/members", async (req) => {
    manager(req);
    const data = member.parse(req.body);
    return transaction(db, async (tx) => {
      const d = await existing(tx, req, data.version);
      const u = (
        await tx.query(
          "select id,active from users where email=$1 for update",
          [data.email],
        )
      ).rows[0];
      if (!u || (!u.active && data.role))
        fail(400, "Choose an active account from People");
      await grant(tx, d, u.id, data.role);
      const out = (
        await tx.query<Stored>(
          "update service_desks set version=version+1 where id=$1 returning *",
          [d.id],
        )
      ).rows[0];
      await audit(tx, "desk", d.id, req.user.id, "Membership changed", {
        user: u.id,
        role: data.role,
      });
      return view(out);
    });
  });
}

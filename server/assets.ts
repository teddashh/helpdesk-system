import { conflictRoutes } from "./reconciliation.js";
import { bulkRoutes } from "./stock-bulk.js";
import {
  licenseRoutes,
  numberSeats,
  reserveSeat,
  releaseSeat,
} from "./stock-seats.js";
import { reportRoutes } from "./stock-reports.js";
import { catalogRoutes, validateModel } from "./stock-catalog.js";
import { fileRoutes } from "./stock-files.js";
import { maintenanceRoutes } from "./stock-service.js";
import { pageRoutes } from "./stock-page.js";
import { admin, staff, idParam, audit as record } from "./auth.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { fail, transaction } from "./db.js";

const id = z.number().int().positive().max(2147483647);
const quantity = z.number().int().min(1).max(1000000000);
const text = z.string().trim().max(256).nullish();
const date = z.union([z.iso.date(), z.literal("")]).nullish();
const note = z.string().trim().max(2000).optional();
const kinds = z.enum([
  "Hardware",
  "License",
  "Accessory",
  "Consumable",
  "Component",
]);
const writable = z.strictObject({
  tag: z.string().trim().min(1).max(191),
  name: z.string().trim().min(1).max(255),
  serial: text,
  model: text,
  category: text,
  location: text,
  quantity,
  status: z.enum(["Ready", "Pending", "Repair", "Retired"]),
  details: z.record(
    z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine(
        (key) => !/^(intune\.|source_(id|table)$)/i.test(key),
        "Reserved inventory source field",
      ),
    z.string().max(4000),
  ),
});
const create = writable.extend({
  kind: kinds.default("Hardware"),
  quantity: quantity.default(1),
  status: writable.shape.status.default("Ready"),
  details: writable.shape.details.default({}),
});
const patch = writable.partial().extend({ version: id });
const checkout = z.strictObject({
  seat: id.optional(),
  version: id,
  user_id: id.nullish(),
  asset_id: id.nullish(),
  target_location: text,
  quantity: quantity.default(1),
  due_at: date,
  note,
});
const checkin = z.strictObject({
  seat: id.optional(),
  version: id,
  allocation_id: id,
  quantity: quantity.optional(),
  note,
});
const audit = z.strictObject({
  version: id,
  location: text,
  next_audit: date,
  note,
});

function checkQuantity(kind: string, value: number) {
  if (kind === "Hardware" && value !== 1)
    fail(400, "A hardware tag identifies exactly one device");
}

const selectAssets = `
SELECT a.id,a.tag,a.name,a.serial,a.model,a.category,a.location,a.kind,a.status,a.quantity,a.unavailable,a.assigned_to,
 case when $1::int is null then a.service_state end as service_state,
 case when $1::int is null then a.legal_hold end as legal_hold,
 case when $1::int is null then coalesce(h.presence,a.details->>'intune.presence') end as managed,
 case when $1::int is null then h.observed_at end as observed_at,
 case when $1::int is null then license_deadline(a.details)::text end as expiry,
 case when $1::int is null then a.details->>'manufacturer' end as manufacturer,
 a.version,a.updated_at,a.last_audit,a.next_audit::text,
 (case when a.kind='License' and license_deadline(a.details)<=current_date then 0 else a.quantity-a.unavailable-coalesce(q.assigned,0) end)::int AS available,
 case when $1::integer is null then coalesce(u.name,q.asset_tag,q.site) else u.name end AS assigned_name
FROM assets a LEFT JOIN users u ON u.id=a.assigned_to LEFT JOIN held_observations h ON a.legal_hold AND h.asset_id=a.id AND h.version=a.version
LEFT JOIN LATERAL(
 SELECT sum(l.quantity) AS assigned, max(target.tag) AS asset_tag, max(l.target_location) AS site,
 bool_or(l.user_id=$1) AS mine FROM allocations l LEFT JOIN assets target ON target.id=l.target_asset_id WHERE l.asset_id=a.id
) q ON true
WHERE ($1::integer IS NULL OR a.assigned_to=$1 OR q.mine) AND ($2::integer IS NULL OR a.id=$2)
`;
export interface Stock {
  id: number;
  version: number;
  legal_hold: boolean;
  kind: string;
  quantity: number;
  status: string;
  used: number;
  unavailable: number;
}
async function change(
  db: Pool,
  request: FastifyRequest,
  version: number,
  action: string,
  apply: (tx: PoolClient, stock: Stock) => Promise<object>,
  graphChange = false,
) {
  const item = idParam(request);
  return transaction(db, async (tx) => {
    if (graphChange) await tx.query("select pg_advisory_xact_lock(739403)");
    const current = await tx.query<Stock>(
      "select id,legal_hold,version,kind,quantity,status,unavailable from assets where id=$1 for update",
      [item],
    );
    const stock = current.rows[0];
    if (!stock) fail(404, "Asset not found");
    if (stock.legal_hold) fail(409, "Under legal hold");
    if (version !== stock.version)
      fail(409, "The asset changed. Refresh and try again.");
    stock.used = (
      await tx.query(
        "select coalesce(sum(quantity),0)::integer as total from allocations where asset_id=$1",
        [item],
      )
    ).rows[0].total;
    const event = await apply(tx, stock);
    const result = await tx.query(
      `update assets set version=version+1,updated_at=now() where id=$1 returning id,version,status`,
      [item],
    );
    await record(tx, "asset", item, request.user.id, action, event);
    return result.rows[0];
  });
}

export async function assign(
  tx: PoolClient,
  stock: Stock,
  input: z.infer<typeof checkout>,
) {
  const { user_id, asset_id, target_location, quantity, due_at } = input;
  if (
    input.seat &&
    (stock.kind !== "License" || quantity !== 1 || input.seat > stock.quantity)
  )
    fail(400, "Invalid license seat");
  if (
    stock.kind === "License" &&
    (
      await tx.query(
        "select 1 from assets where id=$1 and license_deadline(details)<=current_date for update",
        [stock.id],
      )
    ).rowCount
  )
    fail(
      409,
      "License expired or terminated. Update its dates before checkout.",
    );
  if (stock.kind === "License" && quantity > 10000)
    fail(400, "Issue up to 10000 seats at a time");
  if (input.seat) await numberSeats(tx, stock.id);
  if (
    [user_id, asset_id, target_location].filter(Boolean).length !== 1 ||
    stock.id === asset_id
  )
    fail(400, "Choose one assignee other than this asset");
  if (
    !["Ready", "Deployed"].includes(stock.status) ||
    quantity > stock.quantity - stock.used - stock.unavailable
  )
    fail(409, "Not enough deployable stock");
  if (
    user_id &&
    !(
      await tx.query(
        "select id from users where id=$1 and (active or inventory_person) for share",
        [user_id],
      )
    ).rowCount
  )
    fail(400, "Choose an active user");
  if (asset_id) {
    if (
      !(
        await tx.query(
          "select id from assets where id=$1 and kind='Hardware' and status<>'Retired' and not legal_hold and service_state not in ('Out of service','Archived') for share",
          [asset_id],
        )
      ).rowCount
    )
      fail(400, "Choose active hardware");
    const conflict = await tx.query(
      `WITH RECURSIVE parents(id) AS (
   SELECT $1::integer UNION SELECT target_asset_id FROM allocations JOIN parents ON allocations.asset_id=parents.id WHERE target_asset_id IS NOT NULL
   ) SELECT id FROM parents WHERE id=$2`,
      [asset_id, stock.id],
    );
    if (conflict.rowCount)
      fail(409, "This checkout would create an assignment cycle");
  }
  const result = await tx.query(
    `insert into allocations(asset_id,user_id,target_asset_id,target_location,quantity,due_at)
 values($1,$2,$3,$4,$5,$6) returning id`,
    [
      stock.id,
      user_id,
      asset_id,
      target_location || null,
      quantity,
      due_at || null,
    ],
  );
  await tx.query(
    "update assets set status='Deployed',assigned_to=$2 where id=$1",
    [stock.id, stock.kind === "Hardware" ? user_id : null],
  );
  if (input.seat)
    await reserveSeat(tx, stock.id, input.seat, result.rows[0].id);
  else if (stock.kind === "License") await numberSeats(tx, stock.id);
  return { ...input, allocation_id: result.rows[0].id };
}

export function assetRoutes(app: FastifyInstance, db: Pool) {
  app.post("/api/assets/:id/lifecycle", async (req) => {
    admin(req);
    const item = idParam(req);
    const data = z
      .strictObject({
        version: id,
        service_state: z.enum([
          "Unclassified",
          "In service",
          "Spare",
          "Out of service",
          "Archived",
        ]),
        legal_hold: z.boolean(),
        reason: z.string().trim().min(1).max(500),
      })
      .parse(req.body);
    return transaction(db, async (tx) => {
      const old = (
        await tx.query(
          "select service_state,legal_hold,version from assets where id=$1 and kind='Hardware' for update",
          [item],
        )
      ).rows[0];
      if (!old) fail(404, "Hardware not found");
      if (old.version !== data.version)
        fail(409, "Refresh before changing custody");
      if (old.legal_hold && old.service_state !== data.service_state)
        fail(409, "Release the hold before changing service state");
      if (
        data.service_state === "Archived" &&
        old.service_state !== "Archived" &&
        (
          await tx.query(
            "select 1 from allocations where asset_id=$1 or target_asset_id=$1 limit 1",
            [item],
          )
        ).rowCount
      )
        fail(409, "Check in all assignments before archiving");
      const result = await tx.query(
        "update assets set service_state=$2,legal_hold=$3,version=version+1,updated_at=now() where id=$1 returning version",
        [item, data.service_state, data.legal_hold],
      );
      await record(tx, "asset", item, req.user.id, "Lifecycle changed", {
        old,
        ...data,
      });
      return result.rows[0];
    });
  });
  bulkRoutes(app, db);
  licenseRoutes(app, db);
  reportRoutes(app, db);
  conflictRoutes(app, db);
  catalogRoutes(app, db);
  fileRoutes(app, db);
  maintenanceRoutes(app, db);
  pageRoutes(app, db, selectAssets);
  app.get("/api/assets", async (request) => {
    const who = request.user.role === "requester" ? request.user.id : null;
    return (
      await db.query(selectAssets + " order by a.updated_at desc,a.id desc", [
        who,
        null,
      ])
    ).rows;
  });
  app.get("/api/assets/:id", async (request) => {
    const item = idParam(request);
    const who = request.user.role === "requester" ? request.user.id : null;
    return transaction(db, async (tx) => {
      await tx.query(
        "set transaction isolation level repeatable read read only",
      );
      const asset = (await tx.query(selectAssets, [who, item])).rows[0];
      if (!asset) fail(404, "Asset not found");
      const allocations = await tx.query(
        `select l.id,l.user_id,u.name AS user_name,l.target_asset_id AS asset_id,
    coalesce(a.tag,l.target_location) AS asset_tag,l.quantity,l.checked_out,l.due_at::text
    from allocations l left join users u on u.id=l.user_id left join assets a on a.id=l.target_asset_id
    where l.asset_id=$1 and ($2::integer is null or l.user_id=$2) order by l.id desc`,
        [item, who],
      );
      const tickets = await tx.query(
        "select id,subject,status from tickets where asset_id=$1 and ($2::integer is null or requester_id=$2) order by id desc",
        [item, who],
      );
      const history = who
        ? []
        : (
            await tx.query(
              `select h.id,h.action,u.name as actor_name,h.data,h.created_at from history h
    left join users u on u.id=h.actor where h.entity='asset' and h.entity_id=$1 order by h.created_at desc,h.id desc`,
              [item],
            )
          ).rows;
      const details = who
        ? {}
        : (await tx.query("select details from assets where id=$1", [item]))
            .rows[0].details;
      const installed = who
        ? []
        : (
            await tx.query(
              `select a.id,a.tag,a.name,a.kind,sum(l.quantity)::int as quantity
      from allocations l join assets a on a.id=l.asset_id
      where l.target_asset_id=$1 group by a.id order by a.tag`,
              [item],
            )
          ).rows;
      const base = process.env.INVENTORY_ORIGIN;
      const source =
        base &&
        !who &&
        /^\d+$/.test(details.source_id) &&
        ["assets", "licenses"].includes(details.source_table)
          ? new URL(
              (details.source_table === "licenses"
                ? "/licenses/"
                : "/hardware/") + details.source_id,
              z.url({ protocol: /^https?$/ }).parse(base),
            ).href
          : null;
      return {
        source,
        ...asset,
        installed,
        details,
        allocations: allocations.rows,
        tickets: tickets.rows,
        history,
      };
    });
  });
  app.post("/api/assets", async (request, reply) => {
    staff(request);
    const values = create.parse(request.body);
    checkQuantity(values.kind, values.quantity);
    const saved = await transaction(db, async (tx) => {
      const {
        tag,
        name,
        kind,
        quantity,
        model,
        category,
        serial,
        location,
        status,
        details,
      } = values;
      await validateModel(tx, model, details);
      const row = await tx.query(
        `insert into assets(tag,name,kind,quantity,model,category,serial,location,status,details)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id,version,tag,status`,
        [
          tag,
          name,
          kind,
          quantity,
          model,
          category,
          serial,
          location,
          status,
          details,
        ],
      );
      await record(tx, "asset", row.rows[0].id, request.user.id, "Created", {
        tag,
        kind,
        quantity,
      });
      return row.rows[0];
    });
    return reply.code(201).send(saved);
  });
  app.patch("/api/assets/:id", async (request) => {
    staff(request);
    const { version, ...edits } = patch.parse(request.body);
    const fields = Object.keys(edits);
    if (!fields.length) fail(400, "No changes supplied");
    return change(db, request, version, "Updated", async (tx, stock) => {
      if (edits.details !== undefined || edits.model !== undefined) {
        const old = (
          await tx.query("select model,details from assets where id=$1", [
            stock.id,
          ])
        ).rows[0];
        await validateModel(
          tx,
          edits.model === undefined ? old.model : edits.model,
          { ...old.details, ...edits.details },
          old,
        );
      }
      if (edits.quantity !== undefined) {
        checkQuantity(stock.kind, edits.quantity);
        if (
          stock.kind === "License" &&
          (
            await tx.query(
              "select 1 from license_positions where asset_id=$1 and seat>$2 limit 1",
              [stock.id, edits.quantity],
            )
          ).rowCount
        )
          fail(409, "Seat outside the new capacity is still occupied");
        if (edits.quantity < stock.used + stock.unavailable)
          fail(409, "Quantity is less than the current allocations");
      }
      if (edits.status && edits.status !== stock.status && stock.used)
        fail(409, "Check in assigned items before changing status");
      if (
        edits.status === "Retired" &&
        (
          await tx.query(
            "select 1 from allocations where target_asset_id=$1 limit 1",
            [stock.id],
          )
        ).rowCount
      )
        fail(409, "Check in associated items before retiring this device");
      const setters = fields.map((field, i) =>
        field === "details"
          ? `details=details || $${i + 2}::jsonb`
          : `"${field}"=$${i + 2}`,
      );
      await tx.query(`update assets set ${setters.join(",")} where id=$1`, [
        stock.id,
        ...Object.values(edits),
      ]);
      return { fields };
    });
  });
  app.post("/api/assets/:id/checkout", async (request) => {
    staff(request);
    const input = checkout.parse(request.body);
    return change(
      db,
      request,
      input.version,
      "Checked out",
      (tx, stock) => assign(tx, stock, input),
      !!input.asset_id,
    );
  });
  app.post("/api/assets/:id/checkin", async (request) => {
    staff(request);
    const input = checkin.parse(request.body);
    return change(
      db,
      request,
      input.version,
      "Checked in",
      async (tx, stock) => {
        if (stock.kind === "Consumable")
          fail(409, "Consumable withdrawals are final");
        const allocation = (
          await tx.query(
            "select * from allocations where id=$1 and asset_id=$2",
            [input.allocation_id, stock.id],
          )
        ).rows[0];
        if (!allocation) fail(409, "Checkout not found for this asset");
        const returned = input.quantity ?? allocation.quantity;
        if (returned > allocation.quantity)
          fail(409, "Returned quantity exceeds checkout");
        if (input.seat && (stock.kind !== "License" || returned !== 1))
          fail(400, "Invalid license seat");
        if (stock.kind === "License")
          await releaseSeat(tx, stock.id, allocation.id, returned, input.seat);
        if (returned === allocation.quantity)
          await tx.query("delete from allocations where id=$1", [
            allocation.id,
          ]);
        else
          await tx.query(
            "update allocations set quantity=quantity-$2 where id=$1",
            [allocation.id, returned],
          );
        if (stock.kind === "License")
          await tx.query(
            "update assets set unavailable=unavailable+$2 where id=$1 and lower(details->>'reassignable') in ('0','false','no')",
            [stock.id, returned],
          );
        if (returned === stock.used)
          await tx.query(
            "update assets set status=case when status='Deployed' then 'Ready' else status end,assigned_to=null where id=$1",
            [stock.id],
          );
        return {
          ...input,
          user_id: allocation.user_id,
          target_asset_id: allocation.target_asset_id,
          quantity: returned,
        };
      },
    );
  });
  app.post("/api/assets/:id/audit", async (request) => {
    staff(request);
    const input = audit.parse(request.body);
    return change(db, request, input.version, "Audited", async (tx, stock) => {
      await tx.query(
        `update assets set last_audit=now(), location=coalesce($2,location),
    next_audit=case when $3 then $4::date else next_audit end where id=$1`,
        [
          stock.id,
          input.location || null,
          input.next_audit !== undefined,
          input.next_audit || null,
        ],
      );
      return input;
    });
  });
}

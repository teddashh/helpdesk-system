import {
  reconcileInventory,
  type Snapshot,
} from "./migration-reconciliation.js";
import {
  createConnection,
  type Connection,
  type RowDataPacket,
} from "mysql2/promise";
import { Pool, type PoolClient } from "pg";
import { createHash, type Hash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { z } from "zod";

interface Options {
  sourceUrl: string;
  prefix?: string;
  apply: boolean;
  preview?: string;
  customFields?: string[];
}
type Row = Record<string, string | number | null>;
const kinds = {
  assets: "Hardware",
  accessories: "Accessory",
  consumables: "Consumable",
  components: "Component",
  licenses: "License",
};
const auditTypes = new Map([
  ["Asset", "assets"],
  ["Accessory", "accessories"],
  ["Consumable", "consumables"],
  ["Component", "components"],
  ["License", "licenses"],
]);
const properties = [
  "license_name",
  "license_email",
  "termination_date",
  "purchase_cost",
  "purchase_date",
  "order_number",
  "warranty_months",
  "eol_date",
  "min_amt",
  "expiration_date",
  "model_number",
  "asset_eol_date",
  "reassignable",
  "supplier_id",
  "company_id",
  "rtd_location_id",
  "manufacturer_id",
  "category_id",
  "model_id",
  "status_id",
  "location_id",
  "requestable",
];
const identifier = z.string().regex(/^[a-zA-Z0-9_]+$/);
const sourceId = z.coerce
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
const shortType = (input: unknown) =>
  String(input ?? "")
    .split("\\")
    .at(-1) ?? "";
const at = (date: unknown) =>
  date && !String(date).startsWith("0000-") ? String(date) : null;
const text = (value: unknown) => String(value ?? "").trim() || null;

class ImportError extends Error {}

async function openSource(raw: string) {
  const url = new URL(raw);
  if (!["mysql:", "mariadb:"].includes(url.protocol))
    throw new ImportError("Expected a mysql:// or mariadb:// source");
  const ssl = url.searchParams.get("ssl") === "true";
  return createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: ssl ? { rejectUnauthorized: true } : undefined,
    connectTimeout: 10000,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    flags: ["-LOCAL_FILES"],
  });
}

async function readSchema(conn: Connection, prefix: string, plan: Hash) {
  if (prefix) identifier.parse(prefix);
  const [meta] = await conn.query<RowDataPacket[]>(
    "select TABLE_NAME as tbl,COLUMN_NAME as col from information_schema.columns where table_schema=database()",
  );
  const columns = new Map<string, Set<string>>();
  for (const row of meta) {
    if (!row.tbl.startsWith(prefix)) continue;
    const table = row.tbl.slice(prefix.length);
    if (!columns.has(table)) columns.set(table, new Set());
    columns.get(table)?.add(row.col);
  }
  for (const [table, field] of [
    ["assets", "asset_tag"],
    ["users", "email"],
  ]) {
    if (!columns.get(table)?.has(field))
      throw new ImportError("Missing source column " + table + "." + field);
  }
  for (const [table, pivot] of [
    ["components", "components_assets"],
    ["licenses", "license_seats"],
    ["consumables", "consumables_users"],
    ["accessories", "accessories_checkout"],
  ]) {
    if (
      columns.has(table) &&
      !columns.has(pivot) &&
      !(table === "accessories" && columns.has("accessories_users"))
    )
      throw new ImportError("Missing source table " + pivot);
  }
  async function* rows(table: string, fields: string[], allowDeleted = false) {
    const available = columns.get(table);
    if (!available) return;
    if (!available.has("id"))
      throw new ImportError("Missing source id on " + table);
    const projection = [
      "id",
      ...new Set(fields.filter((x) => available.has(x))),
    ]
      .map((c) => "`" + identifier.parse(c) + "`")
      .join(",");
    const active =
      !allowDeleted && available.has("deleted_at")
        ? " and deleted_at is null"
        : "";
    plan.update(JSON.stringify([table, projection, active]));
    let cursor = 0;
    for (;;) {
      const [batch] = await conn.query<RowDataPacket[]>(
        {
          sql:
            "select " +
            projection +
            " from `" +
            prefix +
            identifier.parse(table) +
            "` where id>?" +
            active +
            " order by id limit 1000",
          timeout: 60000,
        },
        [cursor],
      );
      for (const row of batch) {
        cursor = sourceId.parse(row.id);
        plan.update(JSON.stringify(row));
        yield row as Row;
      }
      if (batch.length < 1000) break;
    }
  }
  return { columns, rows };
}

async function copy(conn: Connection, tx: PoolClient, options: Options) {
  const source = new URL(options.sourceUrl);
  const plan = createHash("sha256").update(
    JSON.stringify([
      "inventory-v2",
      source.host,
      source.pathname,
      options.prefix ?? "",
      options.customFields ?? [],
    ]),
  );
  const { columns, rows } = await readSchema(conn, options.prefix ?? "", plan);
  const report = {
    applied: options.apply,
    users: 0,
    catalog: 0,
    nodes: 0,
    memberships: 0,
    unmatchedMemberships: 0,
    unmatchedNodes: 0,
    unmatchedCatalog: 0,
    assets: 0,
    allocations: 0,
    events: 0,
    unavailableSeats: 0,
    skipped: 0,
    orphanHistory: 0,
    customFields: [] as string[],
  };
  await tx.query("select pg_advisory_xact_lock(739402)");
  await tx.query("select pg_advisory_xact_lock(739411)");
  await tx.query(
    "lock table users,assets,allocations,license_positions,snipe_map,inventory_pilot,stock_catalog,organization_nodes,organization_members in share row exclusive mode",
  );
  const pilot = (
    await tx.query(
      "select source_id,target_id from inventory_pilot where promoted_at is null",
    )
  ).rows[0];
  let promoted = false;
  plan.update(JSON.stringify(pilot ?? null));
  // Hash only the stable pre-import state. Preview rolls back rows but advances sequences.
  await tx.query(`declare inventory_plan no scroll cursor for
    select 'database' as kind, current_database() as key, current_schema()::text as state
    union all select 'users',id::text,json_build_array(email,active,role,inventory_profile,inventory_person)::text from users
    union all select 'assets',id::text,json_build_array(tag,kind,version,quantity,unavailable,assigned_to,legal_hold,service_state)::text from assets
    union all select 'allocations',id::text,row_to_json(a)::text from allocations a
    union all select 'seats',asset_id||':'||seat,row_to_json(p)::text from license_positions p
    union all select 'mapping',source_table||':'||source_id,target_id::text from snipe_map
    union all select 'catalog',id::text,json_build_array(kind,name,maker,archived,version)::text from stock_catalog
    union all select 'nodes',id::text,row_to_json(n)::text from organization_nodes n
    union all select 'members',user_id::text,row_to_json(m)::text from organization_members m
    order by 1,2`);
  for (;;) {
    const page = await tx.query("fetch forward 1000 from inventory_plan");
    for (const record of page.rows) plan.update(JSON.stringify(record));
    if (page.rows.length < 1000) break;
  }
  await tx.query("close inventory_plan");
  const mapped = new Map<string, number>();
  const expected = new Map<string, Snapshot>();
  function expectIdentity(
    key: string,
    identity: string,
    hold = false,
    seats = 0,
  ) {
    expected.set(key, { identity, hold, seats, unavailable: 0, custody: [] });
  }
  for (const row of (
    await tx.query("select source_table,source_id,target_id from snipe_map")
  ).rows)
    mapped.set(row.source_table + ":" + row.source_id, row.target_id);
  const lookup = (table: string, id: unknown) => mapped.get(table + ":" + id);
  const done = (table: string, id: unknown) => {
    if (lookup(table, id)) {
      report.skipped++;
      return true;
    }
    return false;
  };
  async function remember(table: string, id: unknown, target: number) {
    await tx.query(
      "insert into snipe_map(source_table,source_id,target_id) values ($1,$2,$3)",
      [table, id, target],
    );
    mapped.set(table + ":" + id, target);
  }
  const descriptions = new Map<string, Row>();
  for (const table of [
    "locations",
    "departments",
    "models",
    "status_labels",
    "categories",
    "companies",
    "manufacturers",
    "suppliers",
    "maintenance_types",
  ]) {
    for await (const row of rows(
      table,
      [
        "name",
        "email",
        "deleted_at",
        "parent_id",
        "company_id",
        "category_id",
        "manufacturer_id",
        "model_number",
        "archived",
        "deployable",
        "pending",
      ],
      true,
    ))
      descriptions.set(table + ":" + row.id, row);
  }
  const get = (table: string, id: unknown) =>
    descriptions.get(table + ":" + id);
  const name = (table: string, id: unknown) => text(get(table, id)?.name);
  for (const [table, kind] of [
    ["manufacturers", "Manufacturer"],
    ["suppliers", "Supplier"],
    ["models", "Model"],
  ]) {
    for (const [key, row] of descriptions) {
      if (!key.startsWith(table + ":") || row.deleted_at || done(table, row.id))
        continue;
      const label = text(row.name);
      if (!label || label.length > 200) {
        report.unmatchedCatalog++;
        continue;
      }
      const candidate = z.email().max(254).safeParse(text(row.email));
      const maker =
        kind === "Model" && lookup("manufacturers", row.manufacturer_id)
          ? (name("manufacturers", row.manufacturer_id) ?? "")
          : "";
      const created = await tx.query(
        "insert into stock_catalog(kind,name,maker,email,notes,archived) values ($1,$2,$3,$4,'',$5) on conflict(kind,name) do nothing returning id",
        [
          kind,
          label,
          maker,
          candidate.success ? candidate.data : "",
          !!Number(row.archived),
        ],
      );
      const target =
        created.rows[0] ??
        (
          await tx.query(
            "select id from stock_catalog where kind=$1 and name=$2 and maker=$3 and not archived",
            [kind, label, maker],
          )
        ).rows[0];
      if (!target) {
        report.unmatchedCatalog++;
        continue;
      }
      await remember(table, row.id, target.id);
      if (created.rowCount) report.catalog++;
    }
  }
  const nodeTypes = new Map([
    ["companies", "Company"],
    ["departments", "Department"],
    ["locations", "Location"],
  ]);
  const attempted = new Set<string>();
  async function directoryNode(
    table: string,
    id: unknown,
    path: string[] = [],
  ): Promise<number | undefined> {
    const key = table + ":" + id;
    if (path.includes(key))
      throw new ImportError("Organization cycle at " + key);
    if (path.length >= 12)
      throw new ImportError("Too many organization levels at " + key);
    const previous = lookup(table, id);
    if (previous || attempted.has(key)) return previous;
    attempted.add(key);
    const row = get(table, id);
    const fallback = table === "companies" && id === 0;
    const title = fallback ? "Snipe-IT" : text(row?.name);
    if (!title || title.length > 100 || title.includes("/") || row?.deleted_at)
      return;
    const kind = nodeTypes.get(table);
    let parent: number | undefined;
    if (table !== "companies") {
      parent = row?.parent_id
        ? await directoryNode(table, row.parent_id, [...path, key])
        : await directoryNode("companies", row?.company_id ?? 0, [
            ...path,
            key,
          ]);
      if (!parent) return;
    }
    const inserted = await tx.query(
      "insert into organization_nodes(kind,name,parent_id) values($1,$2,$3) on conflict do nothing returning id",
      [kind, title, parent],
    );
    const target =
      inserted.rows[0] ??
      (
        await tx.query(
          "select id from organization_nodes where kind=$1 and lower(name)=lower($2) and parent_id is not distinct from $3",
          [kind, title, parent],
        )
      ).rows[0];
    if (!target) return;
    await remember(table, id, target.id);
    if (inserted.rowCount) report.nodes++;
    return target.id;
  }
  for (const [key, row] of descriptions) {
    const table = key.split(":")[0];
    if (
      nodeTypes.has(table) &&
      !row.deleted_at &&
      !(await directoryNode(table, row.id))
    )
      report.unmatchedNodes++;
  }
  if (
    report.nodes &&
    (
      await tx.query(
        "select 1 from organization_tree where cardinality(ancestry)>12 or length(path)>256 limit 1",
      )
    ).rowCount
  )
    throw new ImportError("Imported organization path too long");
  for await (const f of rows("custom_fields", [
    "db_column",
    "field_encrypted",
  ])) {
    const field = String(f.db_column);
    if (
      Number(f.field_encrypted) === 0 &&
      /^_snipeit_[a-z0-9_]+$/i.test(field) &&
      !/(secret|passw|token|credential|key|pin_|recovery)/i.test(field) &&
      options.customFields?.includes(field) &&
      columns.get("assets")?.has(field)
    )
      report.customFields.push(field);
  }
  const roots = new Map<number, number>(
    (
      await tx.query("select id,ancestry[1] root from organization_tree")
    ).rows.map((r) => [r.id, r.root]),
  );
  async function assignMembership(row: Row, user: number) {
    if (
      row.deleted_at ||
      (!row.department_id && !row.location_id) ||
      lookup("membership", row.id)
    )
      return;
    const dept = lookup("departments", row.department_id),
      office = lookup("locations", row.location_id);
    const company = lookup("companies", row.company_id);
    const root = company ?? roots.get(dept ?? office ?? 0);
    if (
      !root ||
      (row.company_id && !company) ||
      (row.department_id && (!dept || roots.get(dept) !== root)) ||
      (row.location_id && (!office || roots.get(office) !== root))
    ) {
      report.unmatchedMemberships++;
      return;
    }
    const result = await tx.query(
      "insert into organization_members(user_id,department_id,location_id) values($1,$2,$3) on conflict(user_id) do nothing",
      [user, dept, office],
    );
    if (result.rowCount) report.memberships++;
    else report.unmatchedMemberships++;
    await remember("membership", row.id, user);
  }
  for await (const row of rows(
    "users",
    [
      "first_name",
      "last_name",
      "username",
      "employee_num",
      "jobtitle",
      "start_date",
      "email",
      "activated",
      "deleted_at",
      "company_id",
      "location_id",
      "department_id",
    ],
    true,
  )) {
    const savePerson = async (user: number) => {
      if (lookup("custodian", row.id)) return;
      const profile = {
        username: text(row.username),
        employee: text(row.employee_num),
        title: text(row.jobtitle),
        start: text(row.start_date),
        department: name("departments", row.department_id),
        company: name("companies", row.company_id),
        location: name("locations", row.location_id),
      };
      await tx.query(
        "update users set inventory_profile=$2,inventory_person=$3 where id=$1",
        [user, profile, !row.deleted_at],
      );
      await remember("custodian", row.id, user);
    };
    const valid = z.email().safeParse(text(row.email)?.toLowerCase());
    const email = valid.success
      ? valid.data
      : "snipe-" + row.id + "@migration.invalid";
    expectIdentity("users:" + row.id, email);
    const existing = lookup("users", row.id);
    if (existing) {
      report.skipped++;
      await savePerson(existing);
      await assignMembership(row, existing);
      continue;
    }
    const label =
      [row.first_name, row.last_name].filter(Boolean).join(" ") ||
      text(row.username) ||
      email;
    const inserted = await tx.query(
      `insert into users(name,email,role,active) values ($1,$2,'requester',$3)
    on conflict(email) do nothing returning id`,
      [label, email, !row.deleted_at && Number(row.activated ?? 1) === 1],
    );
    const target =
      inserted.rows[0]?.id ??
      (await tx.query("select id from users where email=$1", [email])).rows[0]
        .id;
    if (
      (
        await tx.query(
          "select 1 from snipe_map where source_table='users' and target_id=$1 limit 1",
          [target],
        )
      ).rowCount
    )
      throw new ImportError("Duplicate source email at users id " + row.id);
    await remember("users", row.id, target);
    if (inserted.rowCount) report.users++;
    await savePerson(target);
    await assignMembership(row, target);
  }
  for (const [table, kind] of Object.entries(kinds)) {
    const fields = [
      "name",
      "asset_tag",
      "qty",
      "seats",
      "archived",
      "last_audit_date",
      "next_audit_date",
      ...properties,
    ];
    if (table !== "licenses") fields.push("serial");
    if (table === "assets") fields.push(...report.customFields);
    for await (const row of rows(table, fields)) {
      const model = get("models", row.model_id);
      const label = get("status_labels", row.status_id);
      const status =
        Number(row.archived) || Number(label?.archived)
          ? "Retired"
          : Number(label?.pending)
            ? "Pending"
            : label && !Number(label.deployable)
              ? "Repair"
              : "Ready";
      const tag =
        text(row.asset_tag) ?? "SNIPE-" + kind.toUpperCase() + "-" + row.id;
      if (table === "assets") {
        if (row.status_id && !label)
          throw new ImportError("Unresolved status at assets id " + row.id);
        expectIdentity(
          "assets:" + row.id,
          tag,
          text(label?.name)?.toLowerCase() === "legal hold",
        );
      }
      if (table === "licenses")
        expectIdentity(
          "licenses:" + row.id,
          text(row.name) ?? text(model?.name) ?? text(row.model_number) ?? tag,
          false,
          Number(row.qty ?? row.seats),
        );
      const promote =
        table === "assets" &&
        pilot &&
        String(row.id) === String(pilot.source_id);
      if (!promote && done(table, row.id)) continue;
      const category = name(
        "categories",
        row.category_id ?? model?.category_id,
      );
      const modelName = text(model?.name) ?? text(row.model_number);
      const details: Record<string, string> = {
        source_table: table,
        source_id: String(row.id),
      };
      for (const key of [...properties, ...report.customFields])
        if (row[key] != null) details[key] = String(row[key]);
      for (const [key, value] of Object.entries({
        manufacturer: name(
          "manufacturers",
          row.manufacturer_id ?? model?.manufacturer_id,
        ),
        supplier: name("suppliers", row.supplier_id),
        company: name("companies", row.company_id),
        source_status: text(label?.name),
        default_location: name("locations", row.rtd_location_id),
      }))
        if (value) details[key] = value;
      const count =
        table === "assets"
          ? 1
          : z.coerce
              .number()
              .int()
              .nonnegative()
              .parse(row.qty ?? row.seats);
      const values = [
        tag,
        text(row.name) ?? modelName ?? tag,
        text(row.serial),
        modelName,
        category,
        name("locations", row.location_id),
        status,
        kind,
        details,
        count,
        at(row.last_audit_date),
        at(row.next_audit_date),
      ];
      if (promote) {
        const updated = await tx.query(
          `update assets set name=$2,model=$4,category=$5,location=$6,status=$7,details=$9,quantity=$10,last_audit=$11,next_audit=$12,version=version+1,updated_at=now()
        where id=$13 and tag=$1 and serial=$3 and kind=$8 and version=1 and not legal_hold and assigned_to is null and status='Ready'
        and not exists(select from allocations where asset_id=$13 or target_asset_id=$13)
        and exists(select from snipe_map where source_table='assets' and source_id=$14 and target_id=$13)`,
          [...values, pilot.target_id, row.id],
        );
        if (!updated.rowCount)
          throw new ImportError(
            "Changed pilot identity, local edits or occupancy. Reconcile the snapshot first.",
          );
        await tx.query(
          "delete from snipe_map where source_table='initial_state' and source_id=$1 and target_id=$2",
          [row.id, pilot.target_id],
        );
        await tx.query("update inventory_pilot set promoted_at=now()");
        promoted = true;
      } else {
        const item = await tx.query(
          `insert into assets(tag,name,serial,model,category,location,status,kind,details,quantity,last_audit,next_audit)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
          values,
        );
        await remember(table, row.id, item.rows[0].id);
      }
      report.assets++;
    }
  }
  if (pilot && !promoted)
    throw new ImportError("Missing pilot identity in source snapshot");
  const links = [
    ["assets", "assets", "id"],
    [
      columns.has("accessories_checkout")
        ? "accessories_checkout"
        : "accessories_users",
      "accessories",
      "accessory_id",
    ],
    ["components_assets", "components", "component_id"],
    ["consumables_users", "consumables", "consumable_id"],
    ["license_seats", "licenses", "license_id"],
  ];
  for (const [pivot, table, foreign] of links) {
    const key = pivot === "assets" ? "asset_assignments" : pivot;
    const fields = [
      "assigned_to",
      "assigned_type",
      "asset_id",
      "assigned_qty",
      "created_at",
      "last_checkout",
      "expected_checkin",
      "unreassignable_seat",
    ];
    if (foreign !== "id") fields.push(foreign);
    for await (const row of rows(pivot, fields)) {
      const known = done(key, row.id);
      const plan = expected.get(table + ":" + row[foreign]);
      if (known && !plan) continue;
      const item = lookup(table, row[foreign]);
      if (!item) {
        report.skipped++;
        continue;
      }
      if (!row.assigned_to && !row.asset_id) {
        if (table === "licenses" && Number(row.unreassignable_seat)) {
          if (plan) plan.unavailable++;
          if (known) continue;
          const held = await tx.query(
            "update assets set unavailable=unavailable+1,version=version+1,updated_at=now() where id=$1 and quantity > unavailable + (select coalesce(sum(quantity),0) from allocations where asset_id=$1)",
            [item],
          );
          if (!held.rowCount)
            throw new ImportError(
              "Insufficient stock for license seat " + row.id,
            );
          await remember(key, row.id, item);
          report.unavailableSeats++;
        }
        continue;
      }
      const type = shortType(row.assigned_type) || "User";
      const user =
        row.assigned_to && type === "User"
          ? lookup("users", row.assigned_to)
          : null;
      const device =
        row.asset_id ?? (type === "Asset" ? row.assigned_to : null);
      const target = device ? lookup("assets", device) : null;
      const office =
        type === "Location" ? name("locations", row.assigned_to) : null;
      if (
        (device && !target) ||
        (row.assigned_to && !user && !office && type !== "Asset") ||
        (!user && !office && !target)
      )
        throw new ImportError(
          "Unresolved assignment at " + pivot + " id " + row.id,
        );
      const qty = sourceId.parse(row.assigned_qty ?? 1);
      if (plan) {
        if (qty !== 1)
          throw new ImportError(
            "Expected individual custody at " + pivot + " id " + row.id,
          );
        plan.custody.push(JSON.stringify([user, target, office]));
      }
      if (known) continue;
      const updated = await tx.query(
        `update assets set assigned_to=case when kind='Hardware' then $2::int else null end,
   status=case when status='Ready' then 'Deployed' else status end,version=version+1,updated_at=now()
   where id=$1 and quantity-unavailable >= $3+(select coalesce(sum(quantity),0) from allocations where asset_id=$1)`,
        [item, user, qty],
      );
      if (!updated.rowCount)
        throw new ImportError(
          "Insufficient stock for " + pivot + " id " + row.id,
        );
      const allocation = await tx.query(
        `insert into allocations(asset_id,user_id,target_asset_id,target_location,quantity,checked_out,due_at)
    values($1,$2,$3,$4,$5,coalesce($6::timestamptz,now()),$7) returning id`,
        [
          item,
          user,
          target,
          office,
          qty,
          at(row.last_checkout) ?? at(row.created_at),
          at(row.expected_checkin),
        ],
      );
      await remember(key, row.id, allocation.rows[0].id);
      report.allocations++;
    }
  }
  const cycle = await tx.query(`with recursive links(start_id,parent_id) as (
   select asset_id,target_asset_id from allocations where target_asset_id is not null
   union select start_id,target_asset_id from links join allocations a on a.asset_id=parent_id where target_asset_id is not null
   ) select 1 from links where parent_id=start_id limit 1`);
  if (cycle.rowCount)
    throw new ImportError("Circular hardware assignment in source");
  const maintenance = columns.has("maintenances")
    ? "maintenances"
    : "asset_maintenances";
  for await (const row of rows(maintenance, [
    "item_id",
    "item_type",
    "asset_id",
    "asset_maintenance_type",
    "expected_completion_date",
    "name",
    "title",
    "supplier_id",
    "maintenance_type_id",
    "cost",
    "start_date",
    "completion_date",
    "completed_at",
    "created_by",
    "created_at",
  ])) {
    if (done(maintenance, row.id)) continue;
    const type = auditTypes.get(shortType(row.item_type) || "Asset");
    const item = type && lookup(type, row.item_id ?? row.asset_id);
    if (!item) {
      report.orphanHistory++;
      continue;
    }
    const event = await tx.query(
      `insert into history(entity,entity_id,actor,action,data,created_at)
     values ('asset',$1,$2,'Maintenance',$3,coalesce($4::timestamptz,now())) returning id`,
      [
        item,
        lookup("users", row.created_by),
        {
          snipe_id: row.id,
          cost: row.cost,
          name: text(row.name) ?? text(row.title),
          supplier: name("suppliers", row.supplier_id),
          expected_completion_date:
            at(row.expected_completion_date) ?? at(row.completion_date),
          completed_at: at(row.completed_at),
          type:
            name("maintenance_types", row.maintenance_type_id) ??
            text(row.asset_maintenance_type),
        },
        at(row.start_date) ?? at(row.created_at),
      ],
    );
    await remember(maintenance, row.id, event.rows[0].id);
    report.events++;
  }
  for await (const row of rows("action_logs", [
    "item_type",
    "item_id",
    "action_type",
    "created_by",
    "user_id",
    "target_id",
    "target_type",
    "action_date",
    "created_at",
    "quantity",
  ])) {
    const table = auditTypes.get(shortType(row.item_type));
    if (!table || done("action_logs", row.id)) continue;
    const item = lookup(table, row.item_id);
    if (!item) {
      report.orphanHistory++;
      continue;
    }
    const logged = await tx.query(
      `insert into history(entity,entity_id,actor,action,data,created_at)
    values ('asset',$1,$2,$3,$4,coalesce($5::timestamptz,now())) returning id`,
      [
        item,
        lookup("users", row.created_by ?? row.user_id),
        text(row.action_type) ?? "Imported",
        {
          snipe_id: row.id,
          target: shortType(row.target_type),
          source_target_id: row.target_id,
          quantity: row.quantity,
        },
        at(row.action_date) ?? at(row.created_at),
      ],
    );
    await remember("action_logs", row.id, logged.rows[0].id);
    report.events++;
  }
  await tx.query("select initialize_inventory_state()");
  const reconciliation = await reconcileInventory(tx, expected);
  const preview = plan.digest("hex");
  if (options.apply && options.preview !== preview)
    throw new ImportError(
      "Inventory preview changed. Preview and review the current inputs again.",
    );
  if (options.apply && reconciliation.differences)
    throw new ImportError(
      "Reconciliation found conflicting identities, stock or custody. Review the preview and correct the snapshot.",
    );
  return { ...report, preview, reconciliation };
}

export async function migrateSnipe(db: Pool, options: Options) {
  if (options.apply && !/^[a-f0-9]{64}$/.test(options.preview ?? ""))
    throw new ImportError("An apply requires the preview fingerprint.");
  const source = await openSource(options.sourceUrl);
  try {
    await source.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await source.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const tx = await db.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout = '15s'");
      await tx.query("SET LOCAL TIME ZONE 'UTC'");
      const summary = await copy(source, tx, options);
      await source.rollback();
      await tx.query(options.apply ? "COMMIT" : "ROLLBACK");
      return summary;
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally {
      tx.release();
    }
  } finally {
    await source.end();
  }
}

async function main() {
  const { DATABASE_URL, SNIPE_MYSQL_URL, SNIPE_PREFIX, SNIPE_CUSTOM_FIELDS } =
    process.env;
  if (
    !DATABASE_URL ||
    !SNIPE_MYSQL_URL ||
    (process.argv.length !== 2 &&
      (process.argv.length !== 4 || process.argv[2] !== "--apply"))
  )
    throw new ImportError(
      "Set DATABASE_URL and SNIPE_MYSQL_URL. Run migrate with no flags for preview, or --apply <preview> to commit.",
    );
  const db = new Pool({
    connectionString: DATABASE_URL,
    connectionTimeoutMillis: 10000,
  });
  try {
    const summary = await migrateSnipe(db, {
      sourceUrl: SNIPE_MYSQL_URL,
      apply: process.argv[2] === "--apply",
      preview: process.argv[3],
      prefix: SNIPE_PREFIX,
      customFields: SNIPE_CUSTOM_FIELDS?.split(",").map((x) => x.trim()),
    });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await db.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    const code = String((error as { code?: string }).code ?? "");
    const reason =
      error instanceof ImportError
        ? error.message
        : code === "23505"
          ? "Conflicting target identity or asset tag. Check the source mapping."
          : "Check both connections, grants, source columns and target schema.";
    console.error("Import failed", code, reason);
    process.exitCode = 1;
  });

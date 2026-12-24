import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { createConnection, type RowDataPacket } from "mysql2/promise";
import { pilot } from "../server/pilot.js";
import { migrateSnipe } from "../server/migrate.js";

const sourceUrl = process.env.TEST_MYSQL_URL;
test(
  "Snipe-IT snapshot supports rollback, polymorphic allocations, private fields and safe reruns",
  { skip: !sourceUrl && "Set TEST_MYSQL_URL to run the MariaDB import test" },
  async (t) => {
    assert(sourceUrl && process.env.TEST_DATABASE_URL);
    const prefix = "inventory_" + randomBytes(8).toString("hex") + "_";
    const source = await createConnection(sourceUrl);
    const db = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: "-c search_path=" + prefix,
    });
    const tables: string[] = [];
    t.after(async () => {
      for (const table of tables)
        await source.query("drop table if exists " + table);
      await source.end();
      await db.query("drop schema if exists " + prefix + " cascade");
      await db.end();
    });
    await db.query("create schema " + prefix);
    for (const file of ["schema", "policy", "inventory", "portal"])
      await db.query(await readFile("server/" + file + ".sql", "utf8"));
    async function table(name: string, columns: string, values: string) {
      tables.push(prefix + name);
      await source.query(
        "create table " +
          prefix +
          name +
          " (id int primary key, " +
          columns +
          ")",
      );
      await source.query("insert into " + prefix + name + " values " + values);
    }
    await table(
      "users",
      "first_name text,email text,password text,department_id int,location_id int,company_id int",
      "(6,'Pat','pat@example.org','sensitive',8,49,3)",
    );
    await table("manufacturers", "name text", "(7,'Workbench')");
    await table(
      "suppliers",
      "name text,email text",
      "(5,'Channel','sales@example.org')",
    );
    await table(
      "models",
      "name text, category_id int,manufacturer_id int",
      "(9,'Tower',24,7)",
    );
    await table("categories", "name text", "(24,'Computers')");
    await table("companies", "name text", "(3,'North')");
    await table("departments", "name text,company_id int", "(8,'Design',3)");
    await table(
      "locations",
      "name text,company_id int,parent_id int",
      "(49,'Studio',NULL,51),(51,'Main',3,NULL)",
    );
    await table(
      "status_labels",
      "name text,deployable int",
      "(8,'Ready to Deploy',1),(9,'Legal Hold',0)",
    );
    await table(
      "custom_fields",
      "name text,db_column text,field_encrypted int",
      "(1,'Cost Center','_snipeit_cost_center_1',0),(2,'Private','_snipeit_private_2',1)",
    );
    await table(
      "assets",
      "name text,asset_tag text,assigned_to int,assigned_type text,model_id int,status_id int,location_id int,_snipeit_cost_center_1 text,_snipeit_private_2 text",
      "(70,'PC','HW-7',6,'User',9,8,49,'Lab','sensitive'),(80,'Display','HW-8',70,'Asset',9,9,49,NULL,NULL),(90,'Phone','HW-9',49,'Location',9,8,49,NULL,NULL)",
    );
    await table("accessories", "name text,qty int", "(5,'Monitor arm',9)");
    await table(
      "accessories_users",
      "accessory_id int,assigned_to int",
      "(1,5,6)",
    );
    await table(
      "licenses",
      "name text,seats int,serial text",
      "(4,'Graphics',5,'sensitive')",
    );
    await table(
      "license_seats",
      "license_id int,asset_id int,assigned_to int,unreassignable_seat int",
      "(11,4,70,6,0),(12,4,NULL,NULL,1)",
    );
    await table("components", "name text,qty int", "(3,'RAM',6)");
    await table(
      "components_assets",
      "component_id int,assigned_qty int,asset_id int",
      "(10,3,4,70)",
    );
    await table("consumables", "name text,qty int", "(8,'Paper',5)");
    await table(
      "consumables_users",
      "consumable_id int,assigned_to int",
      "(2,8,6)",
    );
    await table(
      "action_logs",
      "item_type text,item_id int,action_type text,note text",
      "(22,'Asset',70,'checkout','sensitive')",
    );
    await table(
      "maintenances",
      "item_id int,item_type text,start_date date,expected_completion_date date,completed_at datetime,cost decimal(10,2),notes text",
      "(1,70,'Asset','2025-01-17','2025-02-03','2025-02-04 11:30:00',34.80,'sensitive')",
    );
    const options = {
      sourceUrl,
      prefix,
      apply: false,
      customFields: ["_snipeit_cost_center_1", "_snipeit_private_2"],
    };
    const isolated = prefix + "pilot";
    const target = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: "-c search_path=" + isolated,
    });
    await target.query("create schema " + isolated);
    try {
      for (const file of ["schema", "policy", "inventory", "portal"])
        await target.query(await readFile("server/" + file + ".sql", "utf8"));
      const device = {
        id: 70,
        asset_tag: "HW-7",
        serial: "S-70",
        model: { name: "PC" },
        assigned_to: null,
        deleted_at: null,
        status_label: { name: "Ready to Deploy", status_meta: "deployable" },
      };
      const { digest } = await pilot(target, device, ["preview"]);
      const imported = await pilot(target, device, ["apply", digest]);
      await source.query(
        "alter table " + prefix + "assets add column serial text",
      );
      await source.query(
        "update " + prefix + "assets set serial='NEW' where id=70",
      );
      await assert.rejects(migrateSnipe(target, options), /pilot identity/);
      await source.query(
        "update " + prefix + "assets set serial='S-70' where id=70",
      );
      const preview = (await migrateSnipe(target, options)).preview;
      await migrateSnipe(target, { ...options, apply: true, preview });
      const row = (await target.query("select * from assets where tag='HW-7'"))
        .rows;
      assert.equal(row.length, 1);
      assert.equal(row[0].id, imported.target);
      assert.equal(row[0].details._snipeit_cost_center_1, "Lab");
      assert.ok(row[0].assigned_to);
      await source.query("alter table " + prefix + "assets drop column serial");
    } finally {
      await target.query("drop schema " + isolated + " cascade");
      await target.end();
    }
    const dry = await migrateSnipe(db, options);
    assert.equal(dry.assets, 7);
    assert.deepEqual(dry.reconciliation.source, {
      people: 1,
      hardware: 3,
      held: 1,
      licenses: 1,
      seats: 5,
      assignedSeats: 1,
      unavailableSeats: 1,
    });
    assert.deepEqual(dry.reconciliation.source, dry.reconciliation.target);
    assert.equal(dry.reconciliation.differences, 0);
    assert(!JSON.stringify(dry).includes("pat@example.org"));
    assert.equal(dry.catalog, 3);
    assert.equal(dry.nodes, 4);
    assert.equal(dry.memberships, 1);
    assert.equal((await db.query("select * from stock_catalog")).rowCount, 0);
    assert.equal(dry.events, 2);
    assert.equal(dry.allocations, 7);
    assert.equal((await db.query("select * from assets")).rowCount, 0);
    const pg = new URL(process.env.TEST_DATABASE_URL);
    pg.searchParams.set("options", "-c search_path=" + prefix);
    const cli = (...args: string[]) =>
      promisify(execFile)(
        process.execPath,
        ["--import", "tsx", "server/migrate.ts", ...args],
        {
          env: {
            ...process.env,
            DATABASE_URL: pg.href,
            SNIPE_MYSQL_URL: sourceUrl,
            SNIPE_PREFIX: prefix,
            SNIPE_CUSTOM_FIELDS: options.customFields.join(","),
          },
        },
      );
    assert.match(dry.preview, /^[a-f0-9]{64}$/);
    assert.equal(JSON.parse((await cli()).stdout).preview, dry.preview);
    await assert.rejects(cli("--apply"), /preview/);
    await source.query(
      "update " + prefix + "assets set assigned_to=51 where id=90",
    );
    await assert.rejects(cli("--apply", dry.preview), /preview changed/);
    await source.query(
      "update " + prefix + "assets set assigned_to=49 where id=90",
    );
    await db.query(
      "insert into users(name,email,role) values ('Pat','pat@example.org','agent')",
    );
    await assert.rejects(cli("--apply", dry.preview), /preview changed/);
    assert.equal((await db.query("select * from assets")).rowCount, 0);
    assert.equal((await db.query("select * from snipe_map")).rowCount, 0);
    await db.query("delete from users");
    const commit = { ...options, apply: true, preview: dry.preview };
    const replay = async () =>
      migrateSnipe(db, {
        ...commit,
        preview: (await migrateSnipe(db, options)).preview,
      });
    const applied = JSON.parse((await cli("--apply", dry.preview)).stdout);
    assert.equal(applied.assets, 7);
    assert.equal(applied.applied, true);
    assert.equal(applied.preview, dry.preview);
    await assert.rejects(migrateSnipe(db, commit), /preview changed/);
    assert.equal(
      (await db.query("select maker from stock_catalog where kind='Model'"))
        .rows[0].maker,
      "Workbench",
    );
    assert.equal(
      (await db.query("select email from stock_catalog where kind='Supplier'"))
        .rows[0].email,
      "sales@example.org",
    );
    const result = await db.query("select * from assets order by tag");
    assert.equal(result.rowCount, 7);
    assert(!JSON.stringify(result.rows).includes("sensitive"));
    const device = result.rows.find((row) => row.tag === "HW-7");
    assert.equal(device.model, "Tower");
    assert.equal(
      result.rows.find((row) => row.tag === "HW-8").legal_hold,
      true,
    );
    await source.query(
      "update " + prefix + "license_seats set asset_id=90 where id=11",
    );
    const drift = await migrateSnipe(db, options);
    assert.equal(drift.reconciliation.differences, 1);
    assert.deepEqual(drift.reconciliation.examples, [
      { table: "licenses", id: "4", fields: ["custody"] },
    ]);
    await assert.rejects(
      migrateSnipe(db, { ...commit, preview: drift.preview }),
      /Reconciliation/,
    );
    await source.query(
      "update " + prefix + "license_seats set asset_id=70 where id=11",
    );
    await source.query(
      "update " + prefix + "assets set status_id=8888 where id=80",
    );
    await assert.rejects(migrateSnipe(db, options), /Unresolved status/);
    await source.query(
      "update " + prefix + "assets set status_id=9 where id=80",
    );
    await source.query(
      "update " + prefix + "status_labels set name='Spare' where id=9",
    );
    const holdDrift = await migrateSnipe(db, options);
    assert.equal(holdDrift.reconciliation.differences, 1);
    assert.equal(holdDrift.reconciliation.target.held, 1);
    await source.query(
      "update " + prefix + "status_labels set name='Legal Hold' where id=9",
    );
    await source.query("delete from " + prefix + "assets where id=90");
    const missing = await migrateSnipe(db, options);
    assert.deepEqual(missing.reconciliation.examples, [
      { table: "assets", id: "90", fields: ["missingSource"] },
    ]);
    await source.query(
      "insert into " +
        prefix +
        "assets values (90,'Phone','HW-9',49,'Location',9,8,49,NULL,NULL)",
    );
    assert.equal(
      result.rows.find((row) => row.kind === "License").unavailable,
      1,
    );
    const events = (await db.query("select * from history")).rows;
    assert.equal(events.length, 2);
    const work = events.find((r) => r.action === "Maintenance").data;
    assert.equal(work.expected_completion_date, "2025-02-03");
    assert.equal(work.completed_at, "2025-02-04 11:30:00");
    await source.query("drop table " + prefix + "maintenances");
    tables.pop();
    await table(
      "asset_maintenances",
      "asset_id int, completion_date date",
      "(2,70,'2027-02-01')",
    );
    await replay();
    const legacy = (
      await db.query(
        "select data from history where action='Maintenance' order by id desc limit 1",
      )
    ).rows[0].data;
    assert.equal(legacy.expected_completion_date, "2027-02-01");
    assert.equal(legacy.completed_at, null);
    assert(!JSON.stringify(events).includes("sensitive"));
    assert.equal(device.category, "Computers");
    assert.equal(device.details["_snipeit_cost_center_1"], "Lab");
    assert.equal(
      (await db.query("select * from users where password is null")).rowCount,
      1,
    );
    assert.equal(
      (await db.query("select sum(quantity)::int n from allocations")).rows[0]
        .n,
      10,
    );
    assert.equal(
      (await db.query("select * from history where action=$1", ["checkout"]))
        .rowCount,
      1,
    );
    assert.deepEqual(
      (
        await db.query(
          "select d.name department,l.name office from organization_members m join organization_nodes d on m.department_id=d.id join organization_nodes l on m.location_id=l.id",
        )
      ).rows,
      [{ department: "Design", office: "Studio" }],
    );
    await db.query(
      "update organization_members set location_id=null,version=2",
    );
    await db.query("update assets set name='Local name' where tag='HW-7'");
    const again = await replay();
    assert.equal(again.assets, 0);
    assert.equal(again.catalog, 0);
    assert.equal(again.nodes, 0);
    assert.equal(again.memberships, 0);
    assert.equal(
      (await db.query("select location_id from organization_members")).rows[0]
        .location_id,
      null,
    );
    assert.equal(
      (await db.query("select path from organization_tree where name='Studio'"))
        .rows[0].path,
      "North / Main / Studio",
    );
    await source.query(
      "update " + prefix + "locations set parent_id=49 where id=51",
    );
    await source.query(
      "insert into " + prefix + "locations values (52,'Self',3,52)",
    );
    await assert.rejects(replay(), /cycle/);
    await source.query("delete from " + prefix + "locations where id=52");
    await source.query(
      "update " + prefix + "locations set parent_id=NULL where id=51",
    );
    assert.equal(again.allocations, 0);
    assert.equal(
      (await db.query("select * from assets where name='Local name'")).rowCount,
      1,
    );
    assert.equal((await db.query("select * from allocations")).rowCount, 7);
    assert.equal(
      (await db.query("select * from history where action=$1", ["checkout"]))
        .rowCount,
      1,
    );
    const [rows] = await source.query<RowDataPacket[]>(
      "select name from " + prefix + "assets where id=70",
    );
    assert.equal(rows[0].name, "PC");
    await source.query(
      "insert into " + prefix + "components values (4,'RAM',1)",
    );
    await source.query(
      "insert into " + prefix + "components_assets values (11,4,99,70)",
    );
    await assert.rejects(replay(), /stock/);
    assert.equal((await db.query("select * from assets")).rowCount, 7);
  },
);

import { inventory } from "./stock.helpers.js";
import { strict as assert } from "node:assert";
import test from "node:test";
test("asset page and CSV enforce custody, exact filters and bounded stable ordering", async (t) => {
  const { db, call, cleanup } = await inventory();
  t.after(cleanup);
  await db.query(
    "insert into assets(tag,name,serial) select 'IT-'||i,'Laptop','S'||i from generate_series(1,10000)i",
  );
  const page = await call("/page?size=25&page=2&sort=updated_at");
  assert.equal(page.statusCode, 200);
  assert.equal(page.json().items.length, 25);
  assert.equal(page.json().total, 10000);
  assert.equal(page.json().items[0].id, 9975);
  assert.equal((await call("/page?sort=unknown")).statusCode, 400);
  assert.equal((await call("/page?size=101")).statusCode, 400);
  await call("/42/checkout", { version: 1, user_id: 2 });
  assert.equal((await call("/page?owner=2")).json().total, 1);
  assert.equal(
    (await call("/page?kind=Hardware&q=pat", undefined, 2)).json().total,
    1,
  );
  assert.equal((await call("/page?owner=2", undefined, 3)).statusCode, 403);
  assert.equal((await call("/page?q=IT-42", undefined, 3)).json().total, 0);
  await call("", { tag: "=2+2", name: "Blue, PC", location: "South" });
  const csv = await call("/export?q=South");
  assert.match(csv.body, /"'=2\+2","Blue, PC"/);
  assert.doesNotMatch(csv.body, /IT-42/);
  assert.doesNotMatch((await call("/export", undefined, 2)).body, /South/);
});
test("imported maintenance remains actionable with independent due and completion dates", async (t) => {
  const { db, call, cleanup } = await inventory();
  t.after(cleanup);
  await call("", { tag: "IT-23", name: "PC" });
  await db.query(
    "insert into history(entity,entity_id,action,data,created_at) values('asset',1,'Maintenance',$1,'2024-01-01')",
    [
      {
        snipe_id: 32,
        name: "Panel",
        expected_completion_date: "2024-06-01",
        type: "Repair",
      },
    ],
  );
  const path = "/1/maintenance";
  const original = (await call(path)).json();
  assert.equal(original.length, 1);
  const ticket = {
    ...original[0],
    version: 1,
    cost: "5.20",
    completed_at: "2024-05-15",
  };
  assert.equal((await call(path, ticket, 2)).statusCode, 403);
  assert.equal(
    (await call(path, { ...ticket, completed_at: "2099-02-01" })).statusCode,
    400,
  );
  const save = await call(path, ticket);
  assert.equal(save.statusCode, 200, save.body);
  assert.equal((await call(path, ticket)).statusCode, 409);
  const result = (await call(path)).json()[0];
  assert.equal(result.expected_completion_date, "2024-06-01");
  assert.equal(result.completed_at, "2024-05-15");
  assert.equal(
    (
      await call(path, {
        version: 2,
        name: "Keyboard",
        type: "Repair",
        start_date: "2024-12-01",
      })
    ).statusCode,
    200,
  );
  assert.equal((await call(path)).json().length, 2);
  assert.equal(
    (await call(path, { ...result, version: 3, archived: true })).statusCode,
    200,
  );
  assert.equal(
    (await call(path)).json().find((v: { id: number }) => v.id === result.id)
      .archived,
    true,
  );
});
test("stock files are bound to the right staff-only record with audited removal", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  await call("", { name: "Tablet", tag: "PD-7" });
  const data = {
    name: "invoice.pdf",
    base64: Buffer.from("asset details").toString("base64"),
    version: 1,
  };
  assert.equal((await call("/1/files", data, 2)).statusCode, 403);
  const saved = await call("/1/files", data);
  assert.equal(saved.statusCode, 200, saved.body);
  const index = (await call("/1/files")).json();
  const path = "/1/files/" + index[0].id;
  assert.equal(index[0].size, 13);
  assert.equal((await call(path)).body, "asset details");
  assert.equal((await call(path, undefined, 2)).statusCode, 403);
  assert.equal((await call("/2/files/" + index[0].id)).statusCode, 404);
  assert.equal((await call(path + "/remove", { version: 1 })).statusCode, 409);
  assert.equal((await call(path + "/remove", { version: 2 })).statusCode, 200);
  assert.equal((await call(path)).statusCode, 404);
  assert.equal((await call("/1")).json().history[0].action, "File removed");
});
test("catalog controls required fieldsets and referenced names without breaking imported assets", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  const base = {
    kind: "Manufacturer",
    name: "Vendor",
    email: "admin@example.org",
  };
  const maker = await call("/catalog", base);
  assert.equal(maker.statusCode, 200, maker.body);
  assert.equal((await call("/catalog", undefined, 2)).statusCode, 403);
  const model = {
    kind: "Model",
    name: "M3",
    maker: "Vendor",
    fields: [
      { name: "RAM", type: "number", required: true },
      { name: "Color", type: "choice", options: ["Red", "Blue"] },
    ],
  };
  assert.equal(
    (await call("/catalog", { ...model, maker: "Gone" })).statusCode,
    400,
  );
  assert.equal((await call("/catalog", model)).statusCode, 200);
  const asset = { tag: "M3-5", name: "Desktop", model: "M3" };
  assert.equal((await call("", asset)).statusCode, 400);
  assert.equal(
    (await call("", { ...asset, details: { RAM: "-1x" } })).statusCode,
    400,
  );
  assert.equal(
    (await call("", { ...asset, details: { RAM: "8", Color: "Black" } }))
      .statusCode,
    400,
  );
  assert.equal(
    (await call("", { ...asset, details: { RAM: "8", Color: "Red" } }))
      .statusCode,
    201,
  );
  assert.equal(
    (await call("/1", { version: 1, details: { RAM: "" } }, 1, "PATCH"))
      .statusCode,
    400,
  );
  const edit = { ...base, ...maker.json(), email: "it@example.org" };
  assert.equal((await call("/catalog", edit)).statusCode, 200);
  assert.equal((await call("/catalog", edit)).statusCode, 409);
  assert.equal((await call("/catalog")).json().entries.length, 2);
});
test("stock reports use month-based straight-line values, alert windows, safe parsing and staff scope", async (t) => {
  const { call, cleanup, db } = await inventory();
  t.after(cleanup);
  const device = {
    name: "Workstation",
    tag: "A5",
    details: {
      purchase_date: "2010-01-01",
      asset_eol_date: "2016-02-01",
      depreciation_months: "48",
      purchase_cost: "1250.80",
      residual_value: "50.35",
      warranty_months: "12",
    },
  };
  assert.equal((await call("", device)).statusCode, 201);
  assert.equal((await call("/reports", undefined, 2)).statusCode, 403);
  assert.equal(
    (await call("", { ...device, tag: "B1", details: { purchase_cost: "-2" } }))
      .statusCode,
    400,
  );
  await db.query(
    "insert into assets(name,tag,details) values('Invalid import','Z1',$1)",
    [
      {
        warranty_months: "oops",
        purchase_date: "2016-02-31",
        purchase_cost: "oops",
      },
    ],
  );
  await call("", {
    name: "Office",
    tag: "F2",
    kind: "License",
    details: { expiration_date: "2020-01-01", min_amt: "1" },
  });
  await call("/1/maintenance", {
    version: 1,
    name: "Display",
    type: "Repair",
    cost: "4.99",
    start_date: "2021-06-01",
  });
  const r = await call("/reports");
  assert.equal(r.statusCode, 200, r.body);
  const { summary, alerts } = r.json();
  const hardware = summary.find((s: { kind: string }) => s.kind === "Hardware");
  assert.equal(Number(hardware.value), 50.35);
  assert.equal(Number(hardware.maintenance), 4.99);
  assert.deepEqual(alerts.map((a: { reason: string }) => a.reason).sort(), [
    "eol",
    "expiry",
    "stock",
    "warranty",
  ]);
  const detail = await call("/1/value");
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.json().warranty, "2011-01-01");
  assert.equal(Number(detail.json().value), 50.35);
});
test("numbered license seats survive returns and protect existing occupants", async (t) => {
  const { call, cleanup, db } = await inventory();
  t.after(cleanup);
  await call("", { name: "Office", kind: "License", quantity: 55, tag: "L1" });
  await db.query(
    "insert into allocations(asset_id,user_id,quantity) values(1,2,1)",
  );
  const page = await call("/1/seats");
  assert.equal(page.statusCode, 200, page.body);
  assert.equal(page.json()[0].recipient, "Pat");
  assert.equal((await call("/1/seats", undefined, 2)).statusCode, 403);
  const pick = { version: 1, user_id: 3, seat: 54 };
  assert.equal((await call("/1/checkout", pick)).statusCode, 200);
  assert.equal(
    (await call("/1/checkout", { ...pick, version: 2 })).statusCode,
    409,
  );
  assert.equal(
    (await call("/1", { version: 2, quantity: 20 }, 1, "PATCH")).statusCode,
    409,
  );
  const assigned = (await call("/1/seats?page=3")).json()[3];
  assert.equal(assigned.recipient, "Sam");
  assert.equal(
    (
      await call("/1/checkin", {
        version: 2,
        seat: 54,
        allocation_id: assigned.allocation_id,
      })
    ).statusCode,
    200,
  );
  assert.equal((await call("/1/seats?page=3")).json()[3].occupied, false);
  await call("/1", { version: 3, details: { reassignable: "0" } }, 1, "PATCH");
  assert.equal(
    (await call("/1/checkin", { version: 4, seat: 1, allocation_id: 1 }))
      .statusCode,
    200,
  );
  const seat = (await call("/1/seats")).json()[0];
  assert.equal(seat.occupied, true);
  assert.equal(seat.allocation_id, null);
});
test("bulk audit and edit are atomic under stale versions, deadlock safe and scoped to staff", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  await call("", { tag: "A-1", name: "Keyboard" });
  await call("", { tag: "A-2", name: "Desk" });
  const records = [
    { id: 2, version: 1 },
    { id: 1, version: 1 },
  ];
  const batch = {
    records,
    audit: true,
    location: "Lab",
    next_audit: "2029-04-01",
  };
  assert.equal((await call("/batch", batch, 2)).statusCode, 403);
  assert.equal(
    (await call("/batch", { ...batch, records: [records[0], records[0]] }))
      .statusCode,
    400,
  );
  const race = await Promise.all([
    call("/batch", batch),
    call("/batch", { ...batch, records: [...records].reverse() }),
  ]);
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
  const stale = [
    { id: 1, version: 2 },
    { id: 2, version: 1 },
  ];
  assert.equal(
    (await call("/batch", { records: stale, location: "Warehouse" }))
      .statusCode,
    409,
  );
  const item = (await call("/1")).json();
  assert.equal(item.location, "Lab");
  assert.equal(item.next_audit, "2029-04-01");
  assert.equal(item.version, 2);
  assert.equal(item.history[0].action, "Audited");
});
test("kind totals count only visible records and never reveal private other inventory", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  await call("", { tag: "A1", name: "Laptop" });
  await call("", { tag: "A2", name: "Phone" });
  await call("/1/checkout", { version: 1, user_id: 2 });
  assert.deepEqual((await call("/totals")).json(), { Hardware: 2 });
  assert.deepEqual((await call("/totals", undefined, 2)).json(), {
    Hardware: 1,
  });
  assert.deepEqual((await call("/totals", undefined, 3)).json(), {});
});
test("a recipient's search ignores locations and devices associated with other seats", async (t) => {
  const { call, cleanup } = await inventory();
  t.after(cleanup);
  await call("", { tag: "L1", name: "Studio", kind: "License", quantity: 3 });
  await call("/1/checkout", { version: 1, user_id: 2 });
  await call("/1/checkout", { version: 2, target_location: "Confidential" });
  assert.equal((await call("/page?q=Confidential")).json().total, 1);
  assert.equal(
    (await call("/page?q=Confidential", undefined, 2)).json().total,
    0,
  );
  assert.equal((await call("/page?q=Studio", undefined, 2)).json().total, 1);
  assert.doesNotMatch(
    (await call("/export?q=Confidential", undefined, 2)).body,
    /Studio/,
  );
});

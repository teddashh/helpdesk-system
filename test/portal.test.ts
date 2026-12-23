import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { buildApp } from "../server/app.js";

async function fixture(t: TestContext) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(
    connectionString && new URL(connectionString).pathname.endsWith("_test"),
  );
  const schema = "portal_" + crypto.randomUUID().replaceAll("-", "");
  const db = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  await db.query("create schema " + schema);
  const password = crypto.randomUUID();
  const app = await buildApp(db, { email: "admin@example.org", password });
  t.after(async () => {
    await db.query("drop schema " + schema + " cascade");
    await app.close();
  });
  await db.query(
    "insert into users(name,email,role) values ('Ruth','ruth@example.org','requester'),('Mark','mark@example.org','agent'),('Paul','paul@example.org','requester')",
  );
  const cookie: Record<number, string> = {};
  for (let id = 1; id <= 4; id++) {
    const sid = crypto.randomUUID();
    const { createHash } = await import("node:crypto");
    await db.query(
      "insert into sessions values($1,$2,now()+interval '1 hour')",
      [createHash("sha256").update(sid).digest("hex"), id],
    );
    cookie[id] = "sid=" + sid;
  }
  async function call(
    user: number,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    payload?: object,
    status = 200,
  ) {
    const r = await app.inject({
      method,
      url: "/api/" + path,
      headers: { cookie: cookie[user] },
      payload,
    });
    assert.equal(r.statusCode, status, path + " " + r.body.slice(0, 320));
    return r.json();
  }
  return { db, call };
}
test("service desk grants are scoped, immediately revocable and version checked", async (t) => {
  const { call } = await fixture(t);
  await call(2, "GET", "portal/permissions", undefined, 403);
  const initial = await call(3, "GET", "portal/access");
  assert.equal(initial.catalog, false);
  assert.equal(initial.knowledge, true);
  const grants = { ...initial, catalog: true, knowledge: false };
  delete grants.version;
  await call(3, "PUT", "portal/permissions/3", { version: 0, grants }, 403);
  await call(1, "PUT", "portal/permissions/2", { version: 0, grants }, 400);
  await call(1, "PUT", "portal/permissions/3", { version: 0, grants });
  await call(1, "PUT", "portal/permissions/3", { version: 0, grants }, 409);
  assert.equal((await call(3, "GET", "portal/access")).catalog, true);
  await call(
    3,
    "POST",
    "articles",
    { title: "Public", body: "Practice", internal: false },
    403,
  );
  await call(1, "PUT", "portal/permissions/3", {
    version: 1,
    grants: { ...grants, catalog: false },
  });
  assert.equal((await call(3, "GET", "portal/access")).catalog, false);
});

test("catalog owners can publish forms, persist validated answers as tickets and retire outdated forms", async (t) => {
  const { call } = await fixture(t);
  const service = {
    name: "Onboarding",
    description: "Access for new employees",
    published: true,
    fields: [
      {
        title: "Role",
        kind: "select",
        required: true,
        choices: ["Sales", "HR"],
      },
      { title: "Start", kind: "date", required: false, choices: [] },
    ],
  };
  await call(2, "POST", "portal/catalog", service, 403);
  await call(3, "POST", "portal/catalog", service, 403);
  const { id } = await call(1, "POST", "portal/catalog", service);
  const path = "portal/catalog/" + id;
  const submit = path + "/submit";
  await call(2, "POST", submit, { version: 1, answers: ["Legal", ""] }, 400);
  await call(
    2,
    "POST",
    submit,
    { version: 1, answers: ["Sales", "2026-02-30"] },
    400,
  );
  const saved = await call(2, "POST", submit, {
    version: 1,
    answers: ["HR", "2026-04-01"],
  });
  const ticket = await call(2, "GET", "tickets/" + saved.ticket_id);
  assert.equal(ticket.category, service.name);
  assert.match(ticket.body, /Role.*HR/);
  assert.equal(ticket.requester_id, 2);
  await call(1, "PUT", path, { ...service, published: false, version: 1 });
  await call(1, "PUT", path, { ...service, published: true, version: 1 }, 409);
  await call(2, "POST", submit, { version: 1, answers: ["HR", ""] }, 409);
  assert.equal((await call(2, "GET", "portal/catalog")).length, 0);
});

test("equipment requests enforce separation, atomic stock and personal signed custody", async (t) => {
  const { call, db } = await fixture(t);
  const { id } = await call(
    1,
    "POST",
    "assets",
    { tag: "A1", name: "Tablet" },
    201,
  );
  await call(
    2,
    "POST",
    "portal/equipment/" + id + "/request",
    { note: "Use in field" },
    409,
  );
  await call(1, "PUT", "portal/equipment/" + id, { published: true });
  const ask = (actor: number) =>
    call(actor, "POST", "portal/equipment/" + id + "/request", {
      note: "Use in field",
    });
  const path = (n: number) => "portal/requests/" + n;
  const approve = { decision: "approved", note: "OK" };
  const my = await ask(1);
  await call(1, "PUT", path(my.id), approve, 403);
  await call(1, "PUT", path(my.id), { decision: "cancelled", note: "" });
  const other = await ask(4);
  const got = await ask(2);
  await call(3, "PUT", path(got.id), approve, 403);
  assert.equal((await call(2, "GET", "portal/requests")).length, 1);
  await call(1, "PUT", path(got.id), approve);
  await call(1, "PUT", path(got.id), approve, 409);
  await call(1, "PUT", path(other.id), approve, 409);
  await call(1, "PUT", path(other.id), {
    decision: "rejected",
    note: "Out of stock",
  });
  const [row] = await call(2, "GET", "portal/receipts");
  assert.equal(row.asset_id, id);
  const receipt = "portal/receipts/" + row.id;
  await call(
    4,
    "POST",
    receipt,
    { signature: "Paul", accepted: true, quantity: 1 },
    404,
  );
  await call(
    2,
    "POST",
    receipt,
    { signature: "Ruth", accepted: true, quantity: 2 },
    409,
  );
  await call(2, "POST", receipt, {
    signature: "Ruth",
    accepted: true,
    quantity: 1,
  });
  await call(
    2,
    "POST",
    receipt,
    { signature: "Ruth", accepted: true, quantity: 1 },
    409,
  );
  assert.equal((await call(2, "GET", "portal/receipts"))[0].signature, "Ruth");
  const asset = await call(1, "GET", "assets/" + id);
  await call(1, "POST", "assets/" + id + "/checkin", {
    version: asset.version,
    allocation_id: row.id,
  });
  assert.equal(
    (await db.query("select signature from portal_receipts")).rows[0].signature,
    "Ruth",
  );
  assert.equal(
    (await call(1, "GET", "portal/requests")).find(
      (r: { id: number }) => r.id === got.id,
    ).signature,
    "Ruth",
  );
});

test("organization tree propagates renames, employees and guards against parent loops", async (t) => {
  const { call } = await fixture(t);
  const base = "portal/organization";
  const company = { name: "North", kind: "Company", parent_id: null };
  await call(2, "GET", base, undefined, 403);
  await call(3, "POST", base, company, 403);
  const { id } = await call(1, "POST", base, company);
  const department = { name: "Field", kind: "Department", parent_id: id };
  const child = await call(1, "POST", base, department);
  const office = await call(1, "POST", base, {
    name: "Harbor",
    kind: "Location",
    parent_id: child.id,
  });
  await call(
    1,
    "PUT",
    base + "/" + child.id,
    { ...department, version: 1, parent_id: office.id },
    409,
  );
  await call(1, "PUT", base + "/" + id, {
    ...company,
    name: "East",
    version: 1,
  });
  await call(1, "PUT", base + "/member/2", {
    department_id: child.id,
    location_id: office.id,
    version: 0,
  });
  await call(
    1,
    "PUT",
    base + "/member/2",
    { department_id: child.id, location_id: office.id, version: 0 },
    409,
  );
  const data = await call(1, "GET", base);
  assert.equal(
    data.nodes.find((r: { id: number }) => r.id === office.id).path,
    "East / Field / Harbor",
  );
  assert.equal(
    data.members.find((r: { user_id: number }) => r.user_id === 2).location_id,
    office.id,
  );
  await call(1, "DELETE", base + "/" + id, undefined, 409);
  await call(1, "DELETE", base + "/" + office.id, undefined, 409);
});

test("only the requester can score closed tickets and supervisors see aggregated responses", async (t) => {
  const { call } = await fixture(t);
  const { id } = await call(2, "POST", "tickets", {
    subject: "Device",
    body: "Broken",
  });
  const path = "portal/ratings";
  const submit = path + "/" + id;
  const rating = { score: 5, comment: "Thanks" };
  await call(2, "PUT", submit, rating, 409);
  await call(2, "GET", path + "?review=1", undefined, 403);
  await call(3, "GET", path + "?review=1", undefined, 403);
  await call(2, "PATCH", "tickets/" + id, { version: 1, status: "Closed" });
  await call(4, "PUT", submit, rating, 404);
  await call(2, "PUT", submit, { ...rating, score: 0 }, 400);
  await call(2, "PUT", submit, rating);
  await call(2, "PUT", submit, { score: 4, comment: "Thanks again" });
  const stats = await call(1, "GET", path + "?review=1");
  assert.equal(stats.total, 1);
  assert.equal(stats.average, 4);
  assert.equal(stats.items[0].comment, "Thanks again");
  assert.equal((await call(4, "GET", path)).total, 0);
  assert.equal((await call(2, "GET", path)).items[0].score, 4);
});

test("knowledge lifecycle separates drafts, publication, history and private feedback", async (t) => {
  const { call } = await fixture(t);
  const input = {
    title: "Travel",
    body: "Request access",
    internal: false,
    category: "Access",
    stage: "draft",
  };
  const { id } = await call(3, "POST", "articles", input);
  const path = "articles/" + id;
  assert.equal((await call(2, "GET", "articles")).length, 0);
  assert.equal((await call(3, "GET", "articles")).length, 0);
  assert.equal((await call(3, "GET", "articles?manage=1")).length, 1);
  await call(2, "GET", "articles?manage=1", undefined, 403);
  await call(2, "GET", path + "/revisions", undefined, 403);
  await call(3, "PUT", path, {
    ...input,
    body: "Request access online",
    stage: "published",
    version: 1,
  });
  await call(3, "PUT", path, { ...input, version: 1 }, 409);
  assert.equal((await call(2, "GET", "articles"))[0].version, 2);
  await call(2, "PUT", path + "/vote", { helpful: true });
  await call(2, "PUT", path + "/vote", { helpful: false });
  assert.equal((await call(3, "GET", "articles?manage=1"))[0].votes, 1);
  assert.equal((await call(3, "GET", "articles?manage=1"))[0].positive, 0);
  await call(3, "PUT", path, { ...input, stage: "archived", version: 2 });
  await call(2, "PUT", path + "/vote", { helpful: true }, 404);
  assert.equal((await call(2, "GET", "articles")).length, 0);
  const rev = await call(3, "GET", path + "/revisions");
  assert.equal(rev.length, 3);
  assert.equal(rev[1].body, "Request access online");
});
test("cohort reports separate unclassified incidents, SLA clocks, agent workload and CSAT visibility", async (t) => {
  const { call, db } = await fixture(t);
  const path = "reports?days=7&priority=High";
  await call(2, "GET", path, undefined, 403);
  await call(1, "GET", "reports?days=0", undefined, 400);
  const { id: asset } = await call(
    1,
    "POST",
    "assets",
    { name: "Phone", tag: "PHONE-1" },
    201,
  );
  await db.query(
    `insert into tickets(subject,requester_id,status,asset_id,assignee_id,priority,created_at,due_at,resolved_at,reply_due,first_reply) values
 ('Screen',2,'Resolved',$1,3,'High',now()-interval '2 days',now()-interval '1 day',now()-interval '29 hours',now()-interval '40 hours',now()-interval '42 hours'),
 ('Question',2,'Pending',$1,3,'High',now()-interval '1 days',now()-interval '12 hours',null,now()-interval '22 hours',null),
 ('Skip',2,'Open',$1,3,'Low',now()-interval '2 days',now()-interval '1 day',null,null,null),
 ('Old',2,'Open',$1,3,'High',now()-interval '9 days',now()-interval '8 days',null,null,null)`,
    [asset],
  );
  await call(2, "PUT", "portal/ratings/1", { score: 5, comment: "Fixed" });
  const initial = await call(1, "GET", path);
  assert.equal(initial.summary.total, 2);
  assert.equal(initial.summary.solved, 1);
  assert.equal(initial.summary.breached, 1);
  assert.equal(initial.summary.first_met, 1);
  assert.equal(initial.summary.average, 5);
  assert.equal(initial.summary.failures, 0);
  assert.equal(initial.trend.length, 7);
  assert.equal(initial.agents[0].name, "Mark");
  assert.equal((await call(3, "GET", path)).summary.average, null);
  const flag = "reports/incidents/1";
  await call(
    2,
    "PUT",
    flag,
    { asset_id: asset, failure: true, revision: 0 },
    403,
  );
  await call(
    3,
    "PUT",
    flag,
    { asset_id: asset + 1, failure: true, revision: 0 },
    409,
  );
  await call(3, "PUT", flag, { asset_id: asset, failure: true, revision: 0 });
  await call(
    3,
    "PUT",
    flag,
    { asset_id: asset, failure: false, revision: 0 },
    409,
  );
  const current = await call(1, "GET", path);
  assert.equal(current.assets[0].failures, 1);
  assert.equal(current.summary.failures, 1);
  const { items } = await call(
    1,
    "GET",
    "reports/incidents?days=7&priority=High&asset_id=" + asset,
  );
  assert.equal(items.length, 2);
  assert.equal(
    items.find((item: { id: number }) => item.id === 1).failure,
    true,
  );
});

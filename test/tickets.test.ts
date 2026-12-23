import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { migrate } from "../server/db.js";
import { openTicket } from "../server/tickets.js";
test("submitted incident persists for a second database connection", async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url && new URL(url).pathname.endsWith("_test"));
  const db = new Pool({ connectionString: url });
  t.after(() => db.end());
  await migrate(db);
  const {
    rows: [person],
  } = await db.query(
    "insert into users(name,email,role) values ('Reader',$1,'requester') returning id",
    [crypto.randomUUID() + "@example.test"],
  );
  const id = await openTicket(db, person.id, {
    subject: "VPN disconnected",
    body: "After waking up",
  });
  const client = await db.connect();
  try {
    const {
      rows: [saved],
    } = await client.query("select * from tickets where id=$1", [id]);
    assert.equal(saved.subject, "VPN disconnected");
    assert.equal(saved.requester_id, person.id);
    assert.equal(saved.status, "Open");
  } finally {
    client.release();
  }
});

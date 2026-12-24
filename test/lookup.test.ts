import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";

test("conversation lookup respects requester ownership and private notes including extra attachments", async (t) => {
  const { call, account, db } = await desk(t);
  const user = await account(),
    other = await account();
  const { id } = await call(
    "POST",
    "tickets",
    { subject: "Hardware", body: "Printer" },
    200,
    user.sid,
  );
  const post = (body: string, internal: boolean) =>
    call("POST", "tickets/" + id + "/messages", { body, internal });
  await post("Try the second socket", false);
  await post("Restricted %_ case", true);
  await db.query(
    "insert into message_files(message_id,position,filename,attachment) select id,2,case when internal then 'classified.xls' else 'handbook.pdf' end,'file' from messages where ticket_id=$1",
    [id],
  );
  const find = (q: string, sid?: string) =>
    call("GET", "tickets/page?q=" + encodeURIComponent(q), undefined, 200, sid);
  assert.equal((await find("socket", other.sid)).total, 0);
  assert.equal((await find("classified", user.sid)).total, 0);
  assert.equal((await find("restricted", user.sid)).total, 0);
  const hit = (await find("handbook", user.sid)).items[0];
  assert.match(hit.snippet, /Try the second socket/);
  assert.equal(
    hit.match_id,
    (await find("socket", user.sid)).items[0].match_id,
  );
  assert.match((await find("%_")).items[0].snippet, /classified.xls/);
  await db.query("update tickets set created_at='2025-06-01T23:59:59Z'");
  assert.equal(
    (await call("GET", "tickets/page?from=2025-06-01&to=2025-06-01")).total,
    1,
  );
  assert.equal((await call("GET", "tickets/page?from=2025-06-02")).total, 0);
  await call(
    "GET",
    "tickets/page?from=2025-06-02&to=2025-06-01",
    undefined,
    400,
  );
});
test("named ticket views persist independently per user and queue", async (t) => {
  const { call, account } = await desk(t);
  const user = await account(),
    agent = await account("agent");
  const path = "tickets/views";
  const view = {
    name: "Hardware",
    filter: "mine",
    priority: "High",
    q: "Laptop",
    from: "2024-01-01",
  };
  await call("POST", path, view, 403, user.sid);
  const saved = await call("POST", path, view);
  await call("POST", path, view, 409);
  assert.equal(
    (await call("GET", path + "?filter=mine"))[0].criteria.q,
    "Laptop",
  );
  assert.equal((await call("GET", path + "?filter=team")).length, 0);
  await call("DELETE", path + "/" + saved.id, undefined, 404, agent.sid);
  await call("DELETE", path + "/" + saved.id);
  assert.equal((await call("GET", path + "?filter=mine")).length, 0);
});

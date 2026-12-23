import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("service desk exposes only configured staff links and counts active views", async (t) => {
  process.env.SUPPORT_LIST_URL =
    "https://example.sharepoint.com/sites/test/Lists/Tickets/My.aspx";
  const { call, account } = await desk(t);
  const user = await account();
  assert.equal((await call("GET", "work")).list, process.env.SUPPORT_LIST_URL);
  assert.equal(
    (await call("GET", "work", undefined, 200, user.sid)).list,
    null,
  );
  await call("POST", "tickets", {
    subject: "Lost device",
    body: "please help",
    requester_id: user.id,
  });
  assert.equal((await call("GET", "work")).counts.unassigned, 1);
});
test("initial file, ownership and atomic send and solve respect stale versions", async (t) => {
  const { call, account, app } = await desk(t);
  const { sid } = await account();
  const { id } = await call(
    "POST",
    "tickets",
    {
      subject: "Screen",
      body: "flickering",
      file: { name: "error.txt", base64: "YWJj" },
    },
    200,
    sid,
  );
  const row = await call("GET", "tickets/" + id);
  assert.equal(row.messages[0].filename, "error.txt");
  assert.equal(
    (
      await app.inject({
        url: "/api/files/" + row.messages[0].id,
        cookies: { sid },
      })
    ).body,
    "abc",
  );
  const url = "tickets/" + id + "/messages";
  const reply = { body: "Fixed", version: row.version, status: "Resolved" };
  await call("POST", url, reply, 403, sid);
  await call("POST", url, { ...reply, version: 678 }, 409);
  await call("POST", url, reply);
  const saved = await call("GET", "tickets/" + id);
  assert.equal(saved.status, "Resolved");
  assert.equal(saved.messages.length, 2);
});

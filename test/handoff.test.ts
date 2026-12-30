import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";

test("assisted submissions carry only reviewed text and scoped references, exactly once across concurrent retries", async (t) => {
  const { call, db, account } = await desk(t);
  const member = await account();
  const thread = crypto.randomUUID();
  const article = await call("POST", "articles", {
    title: "VPN access",
    body: "Open the VPN client.",
    internal: false,
  });
  const ask = (question: string) =>
    call("POST", "assistant", { thread, question }, 200, member.sid);
  assert.equal((await ask("VPN access")).answer, "Open the VPN client.");
  assert.equal((await ask("I need a human agent")).handoff, true);
  const draft = {
    subject: "Review needed",
    body: "I removed the private detail.",
    assistantThread: thread,
  };
  await call("POST", "tickets", draft, 409, (await account()).sid);
  await call("POST", "tickets", { ...draft, body: "" }, 400, member.sid);
  const ids = await Promise.all(
    Array.from({ length: 8 }, () =>
      call("POST", "tickets", draft, 200, member.sid),
    ),
  );
  assert.equal(new Set(ids.map((x) => x.id)).size, 1);
  assert.equal(
    (await db.query("select count(*)::int n from tickets")).rows[0].n,
    1,
  );
  const path = "tickets/" + ids[0].id;
  const row = await call("GET", path);
  assert.equal(row.body, draft.body);
  assert.equal(row.messages.length, 0);
  assert.doesNotMatch(
    JSON.stringify(row),
    /Open the VPN client|I need a human agent/,
  );
  const trace = row.history.filter(
    (h: { action: string }) => h.action === "Assistant handoff",
  );
  assert.equal(trace.length, 1);
  assert.deepEqual(trace[0].data.sources, [
    { id: article.id, version: 1, line: 1 },
  ]);
  assert.deepEqual(
    (await call("GET", path, undefined, 200, member.sid)).history,
    [],
  );
});

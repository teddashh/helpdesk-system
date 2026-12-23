import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("staff can see collaborators, link cases and split public replies; merges enforce identity and preserve files", async (t) => {
  const { call, account } = await desk(t);
  const user = await account(),
    staff = await account("agent");
  const open = (id: number) =>
    call("POST", "tickets", {
      subject: "Laptop",
      body: "Boot issue",
      requester_id: id,
    });
  const a = (await open(user.id)).id,
    b = (await open(user.id)).id,
    c = (await open(1)).id;
  const base = "tickets/" + a;
  await call("PUT", base + "/presence", { editing: true }, 403, user.sid);
  await call("PUT", base + "/presence", { editing: true });
  assert.equal(
    (
      await call("PUT", base + "/presence", { editing: false }, 200, staff.sid)
    )[0].editing,
    true,
  );
  await call("POST", base + "/relations", { mode: "link", target: b });
  assert.equal((await call("GET", "tickets/" + b + "/relations"))[0].id, a);
  const { id } = await call("POST", base + "/messages", {
    body: "Display issue",
    file: { name: "a.txt", base64: "dGVzdA==" },
  });
  const note = await call("POST", base + "/messages", {
    body: "Never public",
    internal: true,
  });
  await call(
    "POST",
    base + "/relations",
    { mode: "split", message: note.id, subject: "New" },
    400,
  );
  const child = await call("POST", base + "/relations", {
    mode: "split",
    message: id,
    subject: "Screen",
  });
  assert.equal(
    (await call("GET", "tickets/" + child.id, undefined, 200, user.sid)).body,
    "Display issue",
  );
  await call(
    "POST",
    base + "/relations",
    { mode: "merge", target: c, version: 1 },
    409,
  );
  await call("POST", base + "/relations", {
    mode: "merge",
    target: b,
    version: 1,
  });
  const merged = await call("GET", "tickets/" + b, undefined, 200, user.sid);
  assert(
    merged.messages.some(
      (row: { filename: string }) => row.filename === "a.txt",
    ),
  );
  assert(!JSON.stringify(merged).includes("Never public"));
  await call("POST", base + "/messages", { body: "late" }, 409);
  await call(
    "POST",
    "tickets/" + b + "/relations",
    { mode: "merge", target: a, version: 2 },
    409,
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";
test("connector requests cannot enable a disabled connector or bypass staff roles", async (t) => {
  const { call, db, account } = await desk(t);
  const a = await account("agent");
  await call("GET", "admin/sync", undefined, 403, a.sid);
  const path = "admin/sync";
  await call("POST", path, { name: "Intune", action: "run" }, 409);
  await db.query(
    "insert into integrations(name,state,message) values('Intune','ok','ok')",
  );
  await call("POST", path, { name: "Intune", action: "pause" });
  await call("POST", path, { name: "Intune", action: "run" }, 409);
  await call("POST", path, { name: "Intune", action: "resume" });
  await call("POST", path, { name: "Intune", action: "run" });
  assert((await call("GET", path)).controls[0].pending);
  await db.query(
    "insert into integrations(name,state,message) values('SharePoint','disabled','disabled')",
  );
  await call("POST", path, { name: "SharePoint", action: "run" }, 409);
});

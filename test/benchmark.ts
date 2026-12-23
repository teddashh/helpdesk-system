import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { buildApp } from "../server/app.js";
const connectionString = process.env.TEST_DATABASE_URL;
assert(
  connectionString && new URL(connectionString).pathname.endsWith("_test"),
);
const schema = "bench_" + randomUUID().replaceAll("-", "");
const db = new Pool({ connectionString, options: "-c search_path=" + schema });
await db.query("create schema " + schema);
const login = { email: "benchmark@example.test", password: randomUUID() };
const app = await buildApp(db, login);
try {
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  const authenticated = await fetch(url + "/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(login),
  });
  const cookie = authenticated.headers.get("set-cookie")!.split(";")[0];
  await db.query(
    "insert into tickets(subject,requester_id) select 'Issue '||n,1 from generate_series(1,500)n",
  );
  await db.query(
    "insert into assets(name,tag) select 'Laptop','IT-'||n from generate_series(1,500)n",
  );
  for (const [path, method] of [
    ["tickets", "GET"],
    ["assets", "GET"],
    ["tickets", "POST"],
    ["tickets/page?size=25", "GET"],
    ["assets/page?size=25", "GET"],
  ]) {
    const paginated = path.includes("/page");
    if (path.startsWith("tickets/page")) {
      await db.query(
        "insert into tickets(subject,requester_id) select 'Issue '||n,1 from generate_series(611,10000)n",
      );
      await db.query(
        "insert into assets(name,tag) select 'Laptop','IT-'||n from generate_series(501,10000)n",
      );
      await db.query("analyze tickets; analyze assets");
    }
    let bytes = 0;
    const times: number[] = [];
    for (let i = 0; i < 110; i++) {
      const start = performance.now();
      const result = await fetch(url + "/api/" + path, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body:
          method === "POST"
            ? JSON.stringify({
                subject: "Display",
                body: "No signal",
                asset_id: 5,
              })
            : undefined,
      });
      const data = await result.text();
      bytes = Buffer.byteLength(data);
      const rows = JSON.parse(data);
      assert.equal(result.status, 200);
      if (paginated) {
        assert.equal(rows.items.length, 25);
        assert.equal(rows.total, 10000);
      } else if (method === "GET") assert.equal(rows.length, 500);
      else assert.ok(rows.id);
      if (i >= 10) times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    console.log(
      method,
      path,
      "p50",
      times[49].toFixed(2),
      "ms p95",
      times[94].toFixed(2),
      "ms",
      bytes,
      "bytes",
    );
  }
} finally {
  await db.query("drop schema " + schema + " cascade");
  await app.close();
}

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

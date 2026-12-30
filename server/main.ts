import { helpdeskName } from "./brand.js";
import { renewals } from "./renewals.js";
import { escalate } from "./policy.js";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import files from "@fastify/static";
import { buildApp } from "./app.js";
import { attachRuntime } from "./runtime.js";
import { dispatch } from "./mail.js";
import { z } from "zod";
async function main() {
  const env = z
    .object({
      DATABASE_URL: z.url(),
      ADMIN_EMAIL: z.email(),
      ADMIN_PASSWORD: z.string().min(12).max(256),
      PORT: z.coerce.number().int().min(1).max(65535).default(3410),
    })
    .parse(process.env);
  if (process.env.SMTP_HOST && !process.env.SMTP_FROM)
    throw new Error("Configure SMTP_FROM");
  const db = new Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
    max: 16,
  });
  db.on("error", (e) =>
    console.error("Database connection interrupted", e.name),
  );
  const app = await buildApp(db, {
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
  });
  const refresh = await attachRuntime(app, db);
  await app.register(files, {
    root: fileURLToPath(new URL("../web/", import.meta.url)),
    list: false,
    redirect: false,
  });
  let changed = "";
  let nextRenewal = 0;
  let task: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (task) return;
    task = (async () => {
      const renew = Date.now() >= nextRenewal;
      if (renew) nextRenewal = Date.now() + 3600000;
      const desks = await app.desks.all();
      // Bound background fan-out so a slow transport cannot block the next desk.
      const run = async () => {
        for (let item = desks.shift(); item; item = desks.shift()) {
          const { desk, db } = item;
          try {
            await db.query(
              "delete from sessions where expires<=now(); delete from viewers where seen<now()-interval '1 minute'",
            );
            if (desk.id === 1) {
              const result = (
                await db.query(
                  "select max(updated_at)::text latest from integrations",
                )
              ).rows[0].latest;
              if (result && result !== changed) refresh(desk.id);
              changed = result;
            }
            if (renew)
              await db.query(
                `delete from mcp_proposals where expires<=now();
                 delete from mcp_keys where expires<=now();
                 delete from assistant_turns where created_at<now()-interval '24 hours'`,
              );
            if (renew && desk.template === "support")
              await db.query(
                "delete from customer_sessions where expires_at <= now(); delete from customer_links where issued_at < now()-interval '15 minutes'",
              );
            if (renew && desk.inventory && (await renewals(db)).processed)
              refresh(desk.id);
            if ((await escalate(db)).processed) refresh(desk.id);
            await dispatch(db, desk);
          } catch {
            console.error("Workspace background task failed", desk.id);
          }
        }
      };
      await Promise.all([run(), run(), run()]);
    })()
      .catch(() => console.error("Background work interrupted, retrying"))
      .finally(() => {
        task = undefined;
      });
  }, 10000);
  const shutdown = async () => {
    clearInterval(timer);
    const stop = setTimeout(() => process.exit(1), 30000);
    await task;
    await app.close();
    clearTimeout(stop);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, shutdown);
  const address = await app.listen({
    port: env.PORT,
    host: process.env.HOST || "127.0.0.1",
  });
  console.log(helpdeskName() + " listening at", address);
}
main().catch((error) => {
  console.error(
    "Startup failed",
    error instanceof z.ZodError
      ? error.issues.map((i) => i.path)
      : error.code || error.message,
  );
  process.exit(1);
});

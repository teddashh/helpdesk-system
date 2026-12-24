import { teamsRoutes, teamsConfig } from "./teams.js";
import { assistantRoutes } from "./assistant.js";
import { workRoutes } from "./work.js";
import { entraConfig, entraRoutes } from "./entra.js";
import { mailRoutes } from "./inbound.js";
import { controlRoutes } from "./controls.js";
import { policyRoutes } from "./policy.js";
import { relationRoutes } from "./relations.js";
import { queueRoutes } from "./queues.js";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { Pool } from "pg";
import { ZodError } from "zod";
import { migrate } from "./db.js";
import { bootstrap, authRoutes } from "./auth.js";
import { ticketRoutes } from "./tickets.js";
import { settingsRoutes } from "./settings.js";
import { assetRoutes } from "./assets.js";
export async function buildApp(
  db: Pool,
  first: { email: string; password: string },
  entra = entraConfig(),
  teams = teamsConfig(),
) {
  const app = Fastify({
    trustProxy:
      process.env.TRUST_GATEWAY === "true"
        ? (_address: string, hop: number) => hop === 0
        : false,
    bodyLimit: 7400000,
    requestTimeout: 30000,
    connectionTimeout: 60000,
  });
  await migrate(db);
  await bootstrap(db, first);
  await app.register(cookie);
  await app.register(helmet);
  await app.register(rateLimit, { global: false });
  app.setErrorHandler(
    (err: Error & { statusCode?: number; code?: string }, req, reply) => {
      if (err instanceof ZodError) {
        const issue = err.issues[0];
        return reply.code(400).send({
          message: [issue.path.join("."), issue.message]
            .filter(Boolean)
            .join(": "),
        });
      }
      if (err.code === "P4410")
        return reply.code(409).send({
          message: "Custody restricted by legal hold or service state",
        });
      if (err.code === "23505")
        return reply.code(409).send({ message: "That record already exists" });
      if (err.code === "23503")
        return reply.code(400).send({ message: "Unknown linked record" });
      if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)
        return reply.code(err.statusCode).send({ message: err.message });
      console.error(req.id, req.routeOptions.url, err.code || err.name);
      return reply
        .code(500)
        .send({ message: "Request failed. Reference " + req.id });
    },
  );
  authRoutes(app, db, entra?.tenant.toLowerCase());
  entraRoutes(app, db, entra);
  workRoutes(app, db);
  assistantRoutes(app, db);
  if (teams) teamsRoutes(app, db, teams);
  mailRoutes(app, db);
  controlRoutes(app, db, { sso: !!entra, teams: !!teams });
  queueRoutes(app, db);
  relationRoutes(app, db);
  policyRoutes(app, db);
  ticketRoutes(app, db);
  settingsRoutes(app, db);
  assetRoutes(app, db);
  app.addHook("onClose", () => db.end());
  return app;
}

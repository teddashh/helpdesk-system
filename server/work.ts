import type { FastifyInstance } from "fastify";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { z } from "zod";

export function workRoutes(app: FastifyInstance, db: Pool) {
  const file = process.env.HELPDESK_LOGO_FILE;
  const logo = file ? readFileSync(file) : null;
  const list = process.env.SUPPORT_LIST_URL
    ? z
        .url({
          protocol: /^https$/,
          hostname: /^[a-z0-9-]+\.sharepoint\.com$/i,
        })
        .parse(process.env.SUPPORT_LIST_URL)
    : null;
  if (logo)
    app.get("/brand.svg", async (_, reply) =>
      reply.type("image/svg+xml").send(logo),
    );
  app.get("/brand.json", async () => ({
    organization: process.env.HELPDESK_ORG || "",
    name: process.env.HELPDESK_NAME || "Relay Desk",
    logo: !!logo,
  }));
  app.get("/api/work", async (req) => {
    const staff = req.user.role !== "requester";
    const counts = (
      await db.query(
        `select count(*)::int active,
    count(*) filter(where assignee_id=$1)::int mine,count(*) filter(where assignee_id is null)::int unassigned,
    count(*) filter(where due_at<now() and paused_at is null)::int overdue
    from tickets where status in ('Open','Pending') and ($2::boolean or requester_id=$1)`,
        [req.user.id, staff],
      )
    ).rows[0];
    return {
      list: staff ? list : null,
      counts,
      mail: process.env.INBOUND_ADDRESS || null,
    };
  });
}

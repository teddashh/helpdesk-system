import { retrieve } from "./retrieval.js";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { staff, audit, digest, idParam } from "./auth.js";
import { transaction, fail } from "./db.js";
import { createTicket, appendReply, patchTicket } from "./tickets.js";
import { call, searches, parseProposal, type Proposal } from "./mcp-tools.js";

const access = z
  .strictObject({
    tickets: z.boolean().default(false),
    proposals: z.boolean().default(false),
  })
  .refine((s) => !s.proposals || s.tickets, "Proposals require ticket access");
const liveKey = `from mcp_keys k join users u on k.owner=u.id
where u.active and u.role in ('admin','agent') and u.version=k.owner_version
and k.expires>clock_timestamp()`;

async function ticket(tx: PoolClient, id: number) {
  // Ordinary replies need not change the optimistic version used by PATCH.
  const row = (
    await tx.query(
      `select id,subject,body,status,priority,requester_id,assignee_id,version,
 updated_at::text stamp,merged_into from tickets where id=$1 for update`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, "Ticket not found");
  const last = (
    await tx.query("select max(id) latest from messages where ticket_id=$1", [
      id,
    ])
  ).rows[0].latest;
  const { stamp, ...details } = row;
  return {
    ...details,
    revision: digest(JSON.stringify([id, row.version, stamp, last])),
  };
}
async function person(tx: PoolClient, id: number, agent = false) {
  const row = (
    await tx.query(
      `select id,name,version from users where id=$1 and active and (not $2 or role<>'requester') for share`,
      [id, agent],
    )
  ).rows[0];
  if (!row) fail(409, "Check the selected account in this workspace.");
  return row;
}
async function reviewContext(tx: PoolClient, p: Proposal) {
  if (p.tool === "propose_create_ticket")
    return { requester: await person(tx, p.input.requester_id) };
  const item = await ticket(tx, p.input.ticket_id);
  if (item.merged_into || item.revision !== p.input.revision)
    fail(409, "Ticket changed. Review the conversation and propose again.");
  return {
    subject: item.subject,
    version: item.version,
    status: item.status,
    priority: item.priority,
    requester: await person(tx, item.requester_id),
    ...(p.tool === "propose_assign_ticket"
      ? { assignee: await person(tx, p.input.assignee_id, true) }
      : {}),
  };
}

async function execute(
  tx: PoolClient,
  owner: number,
  p: Proposal,
  version?: number,
) {
  if (p.tool === "propose_create_ticket")
    return createTicket(tx, owner, p.input);
  const id = p.input.ticket_id;
  if (p.tool === "propose_reply") {
    await appendReply(tx, id, owner, null, {
      body: p.input.body,
      internal: false,
    });
  } else {
    const fields =
      p.tool === "propose_assign_ticket"
        ? { assignee_id: p.input.assignee_id }
        : { priority: p.input.priority, status: p.input.status };
    await patchTicket(tx, id, owner, null, {
      version,
      ...Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined),
      ),
    });
  }
  return id;
}

async function invoke(
  tx: PoolClient,
  token: string,
  knowledge: boolean,
  body: unknown,
) {
  const key = (
    await tx.query(
      `select k.owner,k.tickets,k.proposals ${liveKey} and k.token_hash=$1 for update of k for share of u`,
      [digest(token)],
    )
  ).rows[0];
  if (!key) fail(401, "Invalid or expired MCP key");
  const { tool, input } = call.parse(body);
  const owner = key.owner;
  if (tool === "ask_knowledge_base") {
    if (!knowledge) fail(403, "Knowledge disabled");
    const { question } = searches[tool].parse(input);
    return retrieve(tx, question, "staff");
  }
  if (tool === "search_knowledge_base") {
    if (!knowledge) fail(403, "Knowledge disabled");
    const { query } = searches[tool].parse(input);
    return {
      articles: (
        await tx.query(
          `select id,title,version,left(body,4000) body,length(body)>4000 truncated from articles
 where stage='published' and not internal and strpos(lower(title||' '||category||' '||body),lower($1))>0
 order by updated_at desc nulls last,id desc limit 5`,
          [query],
        )
      ).rows,
    };
  }
  if (!key.tickets) fail(403, "Ticket scope required");
  if (tool === "search_tickets") {
    const { query } = searches[tool].parse(input);
    return {
      tickets: (
        await tx.query(
          `select id,subject,status,priority,requester_id,assignee_id from tickets
 where id::text=$1 or strpos(lower(subject||' '||body),lower($1))>0
 order by (id::text=$1) desc,updated_at desc,id desc limit 20`,
          [query],
        )
      ).rows,
    };
  }
  if (tool === "get_ticket") {
    const { ticket_id } = searches[tool].parse(input);
    const item = await ticket(tx, ticket_id);
    const messages = (
      await tx.query(
        `select author_id,left(body,4000) body,length(body)>4000 truncated,created_at
 from messages where ticket_id=$1 and not internal order by created_at desc,id desc limit 10`,
        [ticket_id],
      )
    ).rows.reverse();
    return { ...item, messages };
  }
  if (!key.proposals) fail(403, "Proposal scope required");
  const payload = parseProposal(tool, input);
  const context = await reviewContext(tx, payload);
  await tx.query(
    "delete from mcp_proposals where owner=$1 and expires<=clock_timestamp()",
    [owner],
  );
  const proposal = (
    await tx.query(
      `insert into mcp_proposals(owner,payload,context)
 select $1,$2,$3 where (select count(*) from mcp_proposals where owner=$1)<20
 returning id,expires`,
      [owner, payload, context],
    )
  ).rows[0];
  if (!proposal) fail(429, "Review pending proposals before adding more");
  await audit(tx, "mcp", owner, owner, "MCP proposed", {
    tool,
    proposal: proposal.id,
  });
  return {
    ...proposal,
    state: "pending_human_approval",
    review: "Agent tools",
  };
}

export function mcpRoutes(app: FastifyInstance) {
  // This endpoint accepts only a dedicated key. A browser session is never sent to the model host.
  app.post(
    "/mcp/:id/tools",
    {
      bodyLimit: 65536,
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const token = /^Bearer (mcp_[a-f0-9]{64})$/.exec(
        req.headers.authorization ?? "",
      )?.[1];
      if (!token) fail(401, "MCP key required");
      const id = idParam(req);
      return transaction(app.desks.root, async (tx) => {
        const desk = (
          await tx.query(
            "select namespace,knowledge from service_desks where id=$1 for share",
            [id],
          )
        ).rows[0];
        if (!desk) fail(401, "Invalid or expired MCP key");
        if (id !== 1) {
          if (!/^service_[a-f0-9]{32}$/.test(desk.namespace))
            fail(403, "Workspace unavailable");
          await tx.query("select set_config('search_path',$1,true)", [
            desk.namespace,
          ]);
        }
        req.deskId = id;
        return invoke(tx, token, desk.knowledge, req.body);
      });
    },
  );
  app.get("/api/mcp", async (req) => {
    staff(req);
    const key = (
      await req.store.query(
        `select k.tickets,k.proposals,k.expires ${liveKey} and k.owner=$1`,
        [req.user.id],
      )
    ).rows[0];
    const pending = key?.proposals
      ? (
          await req.store.query(
            "select id,payload,context,expires from mcp_proposals where owner=$1 and expires>now() order by expires",
            [req.user.id],
          )
        ).rows
      : [];
    return { key: key ?? null, pending };
  });
  app.post("/api/mcp/key", async (req) => {
    staff(req);
    const owner = req.user.id;
    const scopes = access.parse(req.body);
    return transaction(req.store, async (tx) => {
      const token = "mcp_" + randomBytes(32).toString("hex");
      const key = (
        await tx.query(
          `insert into mcp_keys(owner,owner_version,token_hash,tickets,proposals)
 select id,version,$2,$3,$4 from users where active and id=$1 and role in ('admin','agent')
 on conflict(owner) do update set owner_version=excluded.owner_version,token_hash=excluded.token_hash,tickets=excluded.tickets,proposals=excluded.proposals,expires=excluded.expires
 returning expires`,
          [owner, digest(token), scopes.tickets, scopes.proposals],
        )
      ).rows[0];
      if (!key) fail(403, "Staff access required");
      await tx.query("delete from mcp_proposals where owner=$1", [owner]);
      await audit(tx, "mcp", owner, owner, "MCP key issued", scopes);
      return { token, ...key };
    });
  });
  app.delete("/api/mcp/key", async (req) => {
    staff(req);
    return transaction(req.store, async (tx) => {
      await tx.query("delete from mcp_keys where owner=$1", [req.user.id]);
      await audit(tx, "mcp", req.user.id, req.user.id, "MCP key revoked");
      return { ok: true };
    });
  });
  app.post("/api/mcp/review", async (req) => {
    staff(req);
    const { id, decision } = z
      .strictObject({ id: z.uuid(), decision: z.enum(["approve", "reject"]) })
      .parse(req.body);
    const owner = req.user.id;
    return transaction(req.store, async (tx) => {
      const key = await tx.query(
        `select 1 ${liveKey} and k.owner=$1 and k.proposals for update of k for share of u`,
        [owner],
      );
      if (!key.rowCount) fail(403, "Review access expired");
      const row = (
        await tx.query(
          "delete from mcp_proposals where id=$1 and owner=$2 and expires>clock_timestamp() returning payload,context,expires",
          [id, owner],
        )
      ).rows[0];
      if (!row) fail(409, "Proposal unavailable or already reviewed");
      const p = parseProposal(row.payload.tool, row.payload.input);
      const meta = { proposal: id, tool: p.tool };
      if (decision === "reject") {
        await audit(tx, "mcp", owner, owner, "MCP rejected", meta);
        return { rejected: true };
      }
      const context = await reviewContext(tx, p);
      if (!isDeepStrictEqual(context, row.context))
        fail(409, "Review details changed. Propose again.");
      if (
        !(
          await tx.query("select 1 where clock_timestamp()<$1::timestamptz", [
            row.expires,
          ])
        ).rowCount
      )
        fail(409, "Proposal expired");
      const ticketId = await execute(tx, owner, p, row.context.version);
      await audit(tx, "ticket", ticketId, owner, "MCP approved", meta);
      return { id: ticketId };
    });
  });
}

import { uploads, webFiles, addMessage } from "./attachments.js";
import type { Pool, PoolClient } from "pg";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { transaction, fail } from "./db.js";
import { audit, idParam, type User } from "./auth.js";
import { z } from "zod";
const id = z.number().int().positive().max(2147483647);
const priority = z.enum(["Low", "Normal", "High", "Urgent"]);
const status = z.enum(["Open", "Pending", "Resolved", "Closed"]);
const ticket = z.strictObject({
  subject: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(40000),
  requester_id: id.optional(),
  assignee_id: id.nullish(),
  asset_id: id.nullish(),
  priority: priority.default("Normal"),
  category: z.string().trim().min(1).max(120).default("General"),
});
const patch = ticket
  .omit({ body: true, requester_id: true })
  .extend({ status, priority, category: ticket.shape.category.removeDefault() })
  .partial()
  .extend({ version: id, asset_version: id.optional() })
  .refine(
    (data) => !data.asset_version || !!data.asset_id,
    "Select a device first",
  );
const message = z.strictObject({
  body: z.string().trim().max(40000),
  internal: z.boolean().default(false),
  status: status.optional(),
  version: id.optional(),
  ...uploads,
});
const select = `select t.*,r.name requester,a.name assignee,s.tag asset_tag,g.name group_name from tickets t left join desk_teams g on g.id=t.group_id join users r on r.id=t.requester_id
 left join users a on t.assignee_id=a.id left join assets s on t.asset_id=s.id where ($1::int is null or t.requester_id=$1)`;
const scoped = (user: User) => (user.role === "requester" ? user.id : null);
async function checkStaff(tx: PoolClient, assignee?: number | null) {
  if (
    assignee &&
    !(
      await tx.query(
        "select 1 from users where id=$1 and role<>'requester' and active",
        [assignee],
      )
    ).rowCount
  )
    fail(400, "Select an active staff member");
}
async function queue(
  tx: PoolClient,
  ticketId: number,
  actor: number,
  reason: string,
  replyId?: number,
) {
  if (process.env.SMTP_HOST)
    await tx.query(
      `insert into mail_queue(recipient,ticket_id,reason,reply_id)
 select id,$1,$3,$4 from users where id<>$2 and active and id in (select unnest(array[requester_id,assignee_id]) from tickets where id=$1)`,
      [ticketId, actor, reason, replyId],
    );
}
export async function openTicket(db: Pool, actor: number, input: unknown) {
  return transaction(db, (tx) => createTicket(tx, actor, input));
}
export async function createTicket(
  tx: PoolClient,
  actor: number,
  input: unknown,
) {
  const data = ticket.extend(uploads).parse(input);
  const files = webFiles(data);
  const {
    rows: [user],
  } = await tx.query<User>("select id,role from users where id=$1 and active", [
    actor,
  ]);
  if (!user) fail(403, "Inactive account");
  if (user.role === "requester") {
    if ((data.requester_id && data.requester_id !== actor) || data.assignee_id)
      fail(403, "Cannot assign another user");
    if (
      data.asset_id &&
      !(
        await tx.query(
          "select id from assets where id=$1 and (assigned_to=$2 or exists(select 1 from allocations where asset_id=$1 and user_id=$2))",
          [data.asset_id, actor],
        )
      ).rowCount
    )
      fail(403, "Select one of your assigned assets");
  }
  await checkStaff(tx, data.assignee_id);
  const {
    rows: [saved],
  } = await tx.query<{ id: number }>(
    `insert into tickets(requester_id,subject,body,category,priority,asset_id,assignee_id,due_at)
 select $1,$2,$3,$4,$5,$6,$7,now()+hours*interval '1 hour' from sla where priority=$5 returning id`,
    [
      data.requester_id ?? actor,
      data.subject,
      data.body,
      data.category,
      data.priority,
      data.asset_id,
      data.assignee_id,
    ],
  );
  const opening = files.length
    ? await addMessage(tx, saved.id, actor, "", false, files)
    : undefined;
  await audit(tx, "ticket", saved.id, actor, "Created");
  await queue(tx, saved.id, actor, "New ticket", opening?.id);
  return saved.id;
}
export function thread(db: Pool, tid: number, scope: number | null) {
  return db.query(
    `select m.id,u.name author,m.author_id,m.body,m.internal,m.created_at,m.filename,
      (case when m.filename is not null then jsonb_build_array(jsonb_build_object('position',1,'filename',m.filename)) else '[]'::jsonb end ||
       coalesce((select jsonb_agg(jsonb_build_object('position',f.position,'filename',f.filename) order by f.position) from message_files f where f.message_id=m.id),'[]'::jsonb)) files
      from messages m join users u on u.id=m.author_id where m.ticket_id=$1 and ($2::boolean or not internal) order by m.created_at,m.id`,
    [tid, !scope],
  );
}
export function ticketRoutes(app: FastifyInstance, db: Pool) {
  app.get(
    "/api/tickets",
    async (req) =>
      (
        await db.query(select + " order by t.updated_at desc,t.id desc", [
          scoped(req.user),
        ])
      ).rows,
  );
  app.post("/api/tickets", async (req) => {
    const { assistantThread, ...input } = z
      .looseObject({
        assistantThread: z.uuid().optional(),
      })
      .parse(req.body);
    const actor = req.user.id;
    if (!assistantThread) return { id: await openTicket(db, actor, input) };
    if (!req.desk.knowledge) fail(403, "Knowledge disabled");
    return transaction(db, async (tx) => {
      // Serialize only submissions of this thread. A lost response must not create a second case.
      await tx.query("select pg_advisory_xact_lock($1,hashtext($2))", [
        actor,
        assistantThread,
      ]);
      const prior = (
        await tx.query(
          "select ticket_id from assistant_handoffs where user_id=$1 and thread=$2",
          [actor, assistantThread],
        )
      ).rows[0];
      if (prior) return { id: prior.ticket_id };
      const { rows } = await tx.query(
        `select intent,reason,cited from assistant_turns
         where user_id=$1 and thread=$2 and created_at>now()-interval '24 hours'
         order by id desc limit 10`,
        [actor, "web:" + assistantThread],
      );
      if (!rows.length)
        fail(
          409,
          "Assistant conversation expired. Submit as a general request.",
        );
      const id = await createTicket(tx, actor, input);
      await tx.query(
        "insert into assistant_handoffs(user_id,thread,ticket_id) values($1,$2,$3)",
        [actor, assistantThread, id],
      );
      const sources = new Map<
        number,
        { id: number; version: number; line: number }
      >();
      for (const turn of rows)
        for (const source of turn.cited ?? [])
          if (!sources.has(source.id)) sources.set(source.id, source);
      await audit(tx, "ticket", id, actor, "Assistant handoff", {
        intent: rows[0].intent,
        reason: rows[0].reason,
        sources: [...sources.values()].slice(0, 5),
      });
      return { id };
    });
  });
  app.get("/api/tickets/:id", async (req) => {
    const scope = scoped(req.user),
      tid = idParam(req);
    const item = (await db.query(select + " and t.id=$2", [scope, tid]))
      .rows[0];
    if (!item) fail(404, "Ticket not found");
    const messages = await thread(db, tid, scope);
    const history = scope
      ? []
      : (
          await db.query(
            `select action,h.created_at,u.name author,data from history h left join users u on u.id=h.actor where entity='ticket' and entity_id=$1 order by h.id`,
            [tid],
          )
        ).rows;
    const origin =
      (
        await db.query(
          "select source,case when $2 then url end as url from ticket_origins where ticket_id=$1",
          [tid, !scope],
        )
      ).rows[0] ?? null;
    return { ...item, messages: messages.rows, history, origin };
  });
  app.patch("/api/tickets/:id", async (req) => {
    const tid = idParam(req),
      scope = scoped(req.user);
    return transaction(db, (tx) =>
      patchTicket(tx, tid, req.user.id, scope, req.body),
    );
  });
  app.post("/api/tickets/:id/messages", async (req) => {
    const tid = idParam(req),
      scope = scoped(req.user),
      {
        body,
        internal,
        file,
        files,
        status: target,
        version,
      } = message.parse(req.body);
    if (target && scope) fail(403, "Staff only");
    if (target && (!version || internal))
      fail(400, "Send a public reply with a current version");
    if (!file && !files?.length && !body)
      fail(400, "Enter a reply or attach a file");
    if (internal && scope) fail(403, "Staff only");

    return transaction(db, (tx) =>
      appendReply(tx, tid, req.user.id, scope, {
        body,
        internal,
        file,
        files,
        status: target,
        version,
      }),
    );
  });
  app.get("/api/files/:id", async (req, reply) =>
    download(db, req, reply, scoped(req.user)),
  );
}

export async function download(
  db: Pool,
  req: FastifyRequest,
  reply: FastifyReply,
  scope: number | null,
) {
  const { position } = z
    .strictObject({
      position: z.coerce.number().int().min(1).max(10).default(1),
    })
    .parse(req.query);
  const row = (
    await db.query(
      `select case when $3=1 then m.filename else f.filename end filename,
        case when $3=1 then m.attachment else f.attachment end attachment
        from messages m join tickets t on t.id=m.ticket_id
        left join message_files f on f.message_id=m.id and f.position=$3
        where m.id=$1 and m.filename is not null and ($3=1 or f.message_id is not null)
        and ($2::int is null or (not m.internal and t.requester_id=$2))`,
      [idParam(req), scope, position],
    )
  ).rows[0];
  if (!row) fail(404, "File not found");
  return reply
    .header(
      "Content-Disposition",
      "attachment; filename*=UTF-8''" +
        encodeURIComponent(row.filename).replaceAll("'", "%27"),
    )
    .type("application/octet-stream")
    .send(row.attachment);
}

export async function appendReply(
  tx: PoolClient,
  tid: number,
  actor: number,
  scope: number | null,
  {
    body,
    internal,
    file,
    files,
    status: target,
    version,
  }: z.infer<typeof message>,
) {
  const attachments = webFiles({ file, files });
  if (target) {
    const r = await tx.query(
      "select version from tickets where id=$1 for update",
      [tid],
    );
    if (r.rows[0]?.version !== version)
      fail(409, "Ticket changed. Review the conversation.");
  }
  const row = await tx.query(
    `update tickets set updated_at=now(),
 version=version+case when $4::text is not null or not $3 and status in ('Closed','Resolved') then 1 else 0 end,
 status=case when $4 is not null then $4 when not $3 and status in ('Closed','Resolved') then 'Open' else status end,
 resolved_at=case when $4 in ('Resolved','Closed') then coalesce(resolved_at,now()) when $3 then resolved_at end
 where id=$1 and merged_into is null and ($2::int is null or requester_id=$2)`,
    [tid, scope, internal, target],
  );
  if (!row.rowCount) {
    if (
      (
        await tx.query(
          "select 1 from tickets where id=$1 and merged_into is not null and ($2::int is null or requester_id=$2)",
          [tid, scope],
        )
      ).rowCount
    )
      fail(409, "Use the merged ticket");
    fail(404, "Ticket not found");
  }
  const saved = await addMessage(tx, tid, actor, body, internal, attachments);
  if (target)
    await audit(tx, "ticket", tid, actor, "Replied and updated status", {
      status: target,
    });
  if (!internal) await queue(tx, tid, actor, "New reply", saved.id);
  return saved;
}

export async function patchTicket(
  tx: PoolClient,
  tid: number,
  actor: number,
  scope: number | null,
  raw: unknown,
) {
  const input = patch.parse(raw);
  if (
    scope &&
    (Object.keys(input).some((k) => !["version", "status"].includes(k)) ||
      !["Closed", "Open"].includes(input.status || ""))
  )
    fail(403, "Only reopen or close your own tickets");

  const old = (
    await tx.query(
      "select * from tickets where id=$1 and ($2::int is null or requester_id=$2) for update",
      [tid, scope],
    )
  ).rows[0];
  if (!old) fail(404, "Ticket not found");
  if (old.merged_into) fail(409, "Use the merged ticket");
  if (old.version !== input.version)
    fail(409, "Ticket changed. Reload before editing.");
  await checkStaff(tx, input.assignee_id);
  if (input.asset_version) {
    // Quick linking must recheck the displayed device after any custody change.
    const valid = await tx.query(
      `select 1 from assets a where a.id=$1 and a.version=$2 and a.kind='Hardware'
        and (a.assigned_to=$3 or exists(select 1 from allocations x where x.asset_id=a.id and x.user_id=$3))
        for share of a`,
      [input.asset_id, input.asset_version, old.requester_id],
    );
    if (!valid.rowCount)
      fail(409, "Device or assignment changed. Refresh the ticket.");
  }
  const next = { ...old, ...input };
  await tx.query(
    `update tickets set subject=$2,category=$3,priority=$4,status=$5,assignee_id=$6,asset_id=$7,updated_at=now(),version=version+1,
 due_at=case when priority<>$4 then created_at+(select hours from sla where priority=$4)*interval '1 hour' else due_at end,
 resolved_at=case when $5 in ('Resolved','Closed') then coalesce(resolved_at,now()) end where id=$1`,
    [
      tid,
      next.subject,
      next.category,
      next.priority,
      next.status,
      next.assignee_id,
      next.asset_id,
    ],
  );
  await audit(tx, "ticket", tid, actor, "Updated", input);
  await queue(tx, tid, actor, "Ticket updated");
  return { id: tid, version: next.version + 1 };
}

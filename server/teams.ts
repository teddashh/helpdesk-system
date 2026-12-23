import { admin, audit } from "./auth.js";
import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { answer } from "./assistant.js";
import { transaction, fail } from "./db.js";
import { appendReply, createTicket } from "./tickets.js";

interface Options {
  id: string;
  tenant: string;
  secret: string;
  loopback?: string;
}
export function teamsConfig(): Options | undefined {
  const {
    TEAMS_BOT_ID: id,
    TEAMS_BOT_SECRET: secret,
    TEAMS_TENANT_ID: tenant,
    ENTRA_TENANT_ID: entra,
  } = process.env;
  if (!id && !secret && !tenant) return;
  const guid = z.guid().toLowerCase();
  if (
    !secret ||
    !id ||
    !tenant ||
    (entra && entra.toLowerCase() !== tenant.toLowerCase())
  )
    throw Error("Check Teams bot credentials and tenant");
  return { id: guid.parse(id), tenant: guid.parse(tenant), secret };
}
const identifier = z
  .string()
  .min(1)
  .max(512)
  .refine((v) => v !== "." && v !== "..");
const activity = z.object({
  type: z.string(),
  channelId: z.string(),
  id: identifier,
  serviceUrl: z.string(),
  conversation: z.object({
    id: identifier,
    conversationType: z.string().optional(),
  }),
  channelData: z.object({ tenant: z.object({ id: z.guid().toLowerCase() }) }),
  from: z.object({ aadObjectId: z.guid().toLowerCase() }),
  text: z.string().trim().max(40000).optional(),
});
const commands = "ticket <issue> · reply #123 <message> · my tickets";
async function respond(
  tx: PoolClient,
  user: number,
  conversation: string,
  text: string,
) {
  const open = /^(?:ticket|開單)\s+([\s\S]+)/i.exec(text);
  if (open) {
    const id = await createTicket(tx, user, {
      subject: open[1].split("\n")[0].trim().slice(0, 240),
      body: open[1],
      category: "Teams",
    });
    return "Ticket #" + id + " · " + commands;
  }
  if (/^(my tickets|我的工單)$/i.test(text)) {
    const items = (
      await tx.query(
        "select id,status,subject from tickets where requester_id=$1 and merged_into is null order by updated_at desc limit 8",
        [user],
      )
    ).rows;
    return (
      items
        .map((i) => "#" + i.id + " " + i.status + " · " + i.subject)
        .join("\n") || "No tickets · " + commands
    );
  }
  const reply = /^(?:reply|回覆)\s+#?(\d{1,9})\s+([\s\S]+)/i.exec(text);
  if (reply) {
    const id = Number(reply[1]);
    if (
      !(
        await tx.query(
          "select id from tickets where id=$1 and requester_id=$2 and merged_into is null for update",
          [id, user],
        )
      ).rowCount
    )
      return "Ticket not found · " + commands;
    await appendReply(tx, id, user, user, { body: reply[2], internal: false });
    return "Reply added · #" + id;
  }
  if (!text || /^(help|ticket|reply|開單|回覆|說明)$/i.test(text))
    return commands;
  const result = await answer(
    tx,
    user,
    "teams:" + conversation,
    text.slice(0, 2000),
  );
  const sources = result.sources
    .map((s) => "KB #" + s.id + " · " + s.title)
    .join("\n");
  return (
    (result.answer ? result.answer + "\n" + sources : "No confirmed answer.") +
    "\n" +
    commands
  );
}
const issuer = "https://api.botframework.com";
async function deliver(db: Pool, opt: Options, event?: string) {
  const item = (
    await db.query(
      `with next as (select event from teams_inbox i join users u on i.actor=u.id where u.active and exists(select 1 from directory_links d where d.tenant=i.tenant and d.user_id=i.actor and (d.sso or d.managed)) and tenant=$1 and bot=$2 and response is not null and attempts<8
 and (case when $3::text is null then retry_at<=now() else event=$3 and (attempts=0 or retry_at<now()+interval '1 minute') end)
 order by retry_at limit 1 for update of i skip locked)
 update teams_inbox set retry_at=now()+interval '2 minutes',attempts=attempts+1 where event in (select event from next) returning *`,
      [opt.tenant, opt.id, event],
    )
  ).rows[0];
  if (!item) return;
  try {
    const token = await fetch(
      opt.loopback
        ? opt.loopback + "/token"
        : "https://login.microsoftonline.com/" +
            opt.tenant +
            "/oauth2/v2.0/token",
      {
        method: "POST",
        body: new URLSearchParams({
          client_id: opt.id,
          client_secret: opt.secret,
          scope: issuer + "/.default",
          grant_type: "client_credentials",
        }),
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!token.ok) throw Error();
    const bearer = z
      .object({ access_token: z.string().min(1) })
      .parse(await token.json()).access_token;
    const url =
      item.service +
      "v3/conversations/" +
      encodeURIComponent(item.conversation) +
      "/activities/" +
      encodeURIComponent(item.activity);
    const sent = await fetch(url, {
      method: "POST",
      headers: {
        authorization: "Bearer " + bearer,
        "content-type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
      body: JSON.stringify({
        type: "message",
        text: item.response,
        textFormat: "plain",
        replyToId: item.activity,
      }),
    });
    if (!sent.ok) throw Error();
    await db.query("update teams_inbox set response=null where event=$1", [
      item.event,
    ]);
  } catch {
    await db.query(
      "update teams_inbox set retry_at=now()+interval '5 seconds'*power(2,attempts) where event=$1",
      [item.event],
    );
  }
}
export function teamsRoutes(app: FastifyInstance, db: Pool, opt: Options) {
  const local = opt.loopback;
  if (local && !/^http:\/\/127\.0\.0\.1:\d+$/.test(local))
    throw Error("Expected loopback");
  const jwks = createRemoteJWKSet(
    new URL(
      local
        ? local + "/keys"
        : "https://login.botframework.com/v1/.well-known/keys",
    ),
    { timeoutDuration: 4000 },
  );
  app.post("/api/admin/teams/retry", async (req) => {
    admin(req);
    return transaction(db, async (tx) => {
      const queued = (
        await tx.query(
          "update teams_inbox set attempts=0,retry_at=now() where tenant=$1 and bot=$2 and attempts>=8 and retry_at<=now() and response is not null",
          [opt.tenant, opt.id],
        )
      ).rowCount;
      await audit(
        tx,
        "user",
        req.user.id,
        req.user.id,
        "Retry Teams deliveries",
        { queued },
      );
      return { queued };
    });
  });
  let retry: Promise<void> | undefined;
  const timer = setInterval(() => {
    retry ??= deliver(db, opt)
      .catch(() => app.log.error("Teams retry unavailable"))
      .finally(() => {
        retry = undefined;
      });
  }, 10000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await retry;
  });
  app.post(
    "/hooks/teams",
    {
      bodyLimit: 131072,
      config: { rateLimit: { max: 240, timeWindow: "1 minute" } },
    },
    async (req) => {
      const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
      if (!bearer) fail(401, "Connector token required");
      const signed = await jwtVerify(bearer, jwks, {
        issuer,
        audience: opt.id,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "nbf"],
      }).catch(() => fail(401, "Invalid connector token"));
      const key = jwks
        .jwks()
        ?.keys.find((k) => k.kid === signed.protectedHeader.kid);
      if (
        !z
          .object({ endorsements: z.array(z.string()) })
          .safeParse(key)
          .data?.endorsements.includes("msteams")
      )
        fail(401, "Not a Teams signing key");
      const a = activity.parse(req.body);
      const service = signed.payload.serviceurl ?? signed.payload.serviceUrl;
      if (
        a.serviceUrl !== service ||
        a.channelId !== "msteams" ||
        a.channelData.tenant.id !== opt.tenant ||
        a.conversation.conversationType !== "personal" ||
        !(local
          ? a.serviceUrl === local + "/"
          : /^https:\/\/smba\.trafficmanager\.net\/(?:[a-z0-9_-]+\/)*$/i.test(
              a.serviceUrl,
            ))
      )
        fail(403, "Personal Teams conversation required");
      if (a.type !== "message") return { ok: true };
      const event = createHash("sha256")
        .update(JSON.stringify([opt.tenant, opt.id, a.conversation.id, a.id]))
        .digest("hex");
      await transaction(db, async (tx) => {
        const actor = (
          await tx.query(
            "select u.id from users u join directory_links d on d.user_id=u.id where d.tenant=$1 and d.external_id=$2 and u.active and (d.sso or d.managed) for share of u,d",
            [opt.tenant, a.from.aadObjectId],
          )
        ).rows[0]?.id;
        if (!actor) fail(403, "Sign in with Microsoft first");
        const saved = await tx.query(
          "insert into teams_inbox(event,tenant,bot,actor,service,conversation,activity) values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning event",
          [
            event,
            opt.tenant,
            opt.id,
            actor,
            a.serviceUrl,
            a.conversation.id,
            a.id,
          ],
        );
        if (!saved.rowCount) return;
        const message = await respond(
          tx,
          actor,
          a.conversation.id,
          a.text ?? "",
        );
        await tx.query("update teams_inbox set response=$2 where event=$1", [
          event,
          message,
        ]);
      });
      await deliver(db, opt, event);
      return { ok: true };
    },
  );
}

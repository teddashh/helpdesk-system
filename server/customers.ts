import { retrieve } from "./retrieval.js";
import { submitForm } from "./catalog.js";
import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { uploads } from "./attachments.js";
import { idParam, digest } from "./auth.js";
import { fail, transaction } from "./db.js";
import { portalOrigin, publicSupport } from "./external.js";
import { mailTransport } from "./mail.js";
import { openTicket, appendReply, thread, download } from "./tickets.js";

const secret = () => randomBytes(32).toString("base64url");
const address = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});
const login = z.strictObject({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const body = z.string().trim().max(40000);
const create = z.strictObject({
  subject: z.string().trim().min(1).max(240),
  body: body.min(1),
  files: uploads.files,
});
const reply = z
  .strictObject({
    body,
    version: z.number().int().positive(),
    files: uploads.files,
  })
  .refine((r) => r.body || r.files?.length, "Enter a message or attach a file");
const limit = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
});
const base = "/support/:desk";

export function customerRoutes(app: FastifyInstance) {
  async function workspace(req: FastifyRequest) {
    const { desk } = z
      .object({ desk: z.string().regex(/^[1-9]\d{0,8}$/) })
      .parse(req.params);
    const id = Number(desk);
    const origin = portalOrigin();
    if (!publicSupport(id) || !origin) fail(404, "Support portal unavailable");
    const d = await app.desks.resolve(id);
    if (
      d.template !== "support" ||
      !d.mail ||
      d.mail === process.env.INBOUND_ADDRESS?.toLowerCase()
    )
      fail(404, "Support portal unavailable");
    return { ...d, mail: d.mail, origin, id };
  }
  async function customer(req: FastifyRequest) {
    const { db, name, knowledge } = await workspace(req);
    const token = req.headers.authorization?.match(
      /^Bearer ([A-Za-z0-9_-]{43})$/,
    )?.[1];
    if (!token) fail(401, "Sign in required");
    const hash = digest(token);
    const user = (
      await db.query<{ id: number }>(
        "select u.id from customer_sessions s join users u on u.id=s.user_id where s.digest=$1 and s.expires_at>now() and u.active and u.external_customer and u.role='requester'",
        [hash],
      )
    ).rows[0];
    if (!user) fail(401, "Sign in required");
    return { db, name, knowledge, id: user.id, hash };
  }
  app.addHook("onRequest", async (req, res) => {
    if (!req.routeOptions.url?.startsWith("/support/")) return;
    res.header("Cache-Control", "private, no-store");
    const origin = req.headers.origin;
    if (
      !["GET", "HEAD"].includes(req.method) &&
      (req.headers["sec-fetch-site"] === "cross-site" ||
        (origin && origin !== portalOrigin()))
    )
      fail(403, "Unexpected origin");
  });
  app.get(base, limit(60), async (req) => {
    const { name, prefix, knowledge } = await workspace(req);
    return { name, prefix, knowledge };
  });
  app.post(base + "/access", limit(8), async (req) => {
    const { email } = address.parse(req.body);
    const { db, mail, origin, id } = await workspace(req);
    const code = secret(),
      hash = digest(code);
    const issued = await db.query(
      `insert into customer_links(email,digest)
      select $1,$2 where not exists(select from users where email=$1 and (not external_customer or not active or role<>'requester'))
      on conflict(email) do update set digest=excluded.digest,issued_at=now(),redeemed_at=null
      where customer_links.issued_at<now()-interval '1 minute'`,
      [email, hash],
    );
    if (issued.rowCount) {
      const transport = mailTransport();
      try {
        await transport.sendMail({
          from: mail,
          to: email,
          subject: "Sign in to customer support · 登入客服中心",
          text:
            "Open this single-use link within 15 minutes. If you did not request it, ignore this message.\n請於 15 分鐘內開啟此一次性連結。若非本人申請，請忽略這封信。\n\n" +
            origin +
            "/?support=" +
            id +
            "#access=" +
            code,
        });
      } catch {
        await db.query("delete from customer_links where digest=$1", [hash]);
        fail(503, "Sign-in email unavailable. Try again later.");
      } finally {
        transport.close();
      }
    }
    return { ok: true };
  });
  app.post(base + "/session", limit(16), async (req) => {
    const { db } = await workspace(req);
    const { code } = login.parse(req.body);
    return transaction(db, async (tx) => {
      const email = (
        await tx.query(
          `update customer_links set redeemed_at=now() where digest=$1 and redeemed_at is null and issued_at>now()-interval '15 minutes' returning email`,
          [digest(code)],
        )
      ).rows[0]?.email;
      if (!email) fail(401, "Link expired or already used");
      await tx.query(
        `insert into users(id,name,email,role,external_customer) values(nextval('customer_ids'),$1,$1,'requester',true) on conflict(email) do nothing`,
        [email],
      );
      const user = (
        await tx.query(
          "select id from users where email=$1 and active and external_customer and role='requester' for share",
          [email],
        )
      ).rows[0];
      if (!user) fail(401, "Link expired or already used");
      const token = secret();
      await tx.query(
        "insert into customer_sessions(digest,user_id)values($1,$2)",
        [digest(token), user.id],
      );
      return { token, email };
    });
  });
  app.delete(base + "/session", limit(30), async (req) => {
    const { db, hash } = await customer(req);
    await db.query("delete from customer_sessions where digest=$1", [hash]);
    return { ok: true };
  });
  app.post(base + "/assistant", limit(20), async (req) => {
    const { db, knowledge } = await customer(req);
    if (!knowledge) fail(404, "Knowledge unavailable");
    const { question } = z
      .strictObject({
        question: z.string().trim().min(1).max(2000),
      })
      .parse(req.body);
    // Customer questions never enter employee chat history or a model provider.
    return retrieve(db, question, "external");
  });
  app.get(base + "/forms", limit(60), async (req) => {
    const { db } = await customer(req);
    return (
      await db.query(
        "select id,name,description,version,fields from portal_catalog where published and external order by name",
      )
    ).rows;
  });
  app.post(base + "/forms/:id/submit", limit(10), async (req) => {
    const { db, id } = await customer(req);
    return { id: await submitForm(db, id, idParam(req), req.body, true) };
  });
  app.get(base + "/tickets", limit(120), async (req) => {
    const { db, id } = await customer(req);
    return (
      await db.query(
        "select id,subject,status,updated_at from tickets where requester_id=$1 order by updated_at desc,id desc",
        [id],
      )
    ).rows;
  });
  app.post(base + "/tickets", limit(10), async (req) => {
    const { db, id } = await customer(req);
    return {
      id: await openTicket(db, id, {
        ...create.parse(req.body),
        category: "Customer support",
      }),
    };
  });
  app.get(base + "/tickets/:id", limit(120), async (req) => {
    const { db, id, name } = await customer(req);
    const tid = idParam(req);
    const ticket = (
      await db.query(
        "select id,subject,status,body,version from tickets where id=$1 and requester_id=$2",
        [tid, id],
      )
    ).rows[0];
    if (!ticket) fail(404, "Ticket not found");
    const messages = (await thread(db, tid, id)).rows.map((m) => ({
      id: m.id,
      author: m.author_id === id ? "You" : name,
      mine: m.author_id === id,
      body: m.body,
      files: m.files,
      created_at: m.created_at,
    }));
    return { ...ticket, messages };
  });
  app.post(base + "/tickets/:id/messages", limit(30), async (req) => {
    const { db, id } = await customer(req);
    const tid = idParam(req),
      data = reply.parse(req.body);
    return transaction(db, async (tx) => {
      const row = (
        await tx.query(
          "select version from tickets where id=$1 and requester_id=$2 for update",
          [tid, id],
        )
      ).rows[0];
      if (!row) fail(404, "Ticket not found");
      if (row.version !== data.version)
        fail(409, "Ticket changed. Refresh the conversation.");
      await appendReply(tx, tid, id, id, { ...data, internal: false });
      return { ok: true };
    });
  });
  app.get(base + "/files/:id", limit(60), async (req, res) => {
    const { db, id } = await customer(req);
    return download(db, req, res, id);
  });
}

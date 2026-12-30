import { test } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { deliver } from "../server/teams.js";
import { desk } from "./desk.js";
test("signed personal Teams activity, retries, source, custody and requester-only replies", async (t) => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = {
    ...(await exportJWK(publicKey)),
    kid: "dev",
    endorsements: ["msteams"],
  };
  const tenant = crypto.randomUUID(),
    oid = crypto.randomUUID(),
    id = crypto.randomUUID();
  const messages: string[] = [];
  const cards: {
    actions: { data: { token: string } }[];
    body: { id: string; choices?: { value: string }[] }[];
  }[] = [];
  let reject = true;
  let duringAuth: (() => Promise<void>) | undefined;
  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/keys") return res.end(JSON.stringify({ keys: [key] }));
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/token") {
      const hook = duringAuth;
      duringAuth = undefined;
      await hook?.();
      assert.equal(new URLSearchParams(body).get("client_secret"), "simulated");
      return res.end('{"access_token":"test"}');
    }
    assert.match(req.url!, /^\/v3\/conversations\/(c|d)\/activities(\/|$)/);
    assert.equal(req.headers.authorization, "Bearer test");
    if (reject) {
      res.writeHead(503);
      reject = false;
    } else {
      const data = JSON.parse(body);
      messages.push(data.text);
      if (data.attachments?.length) cards.push(data.attachments[0].content);
    }
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const { db, app, account, call } = await desk(t, undefined, {
    id,
    tenant,
    secret: "simulated",
    loopback: origin,
  });
  const user = await account();
  await db.query(
    "insert into directory_links(tenant,external_id,user_id,sso,managed) values($1,$2,$3,true,false)",
    [tenant, oid, user.id],
  );
  await db.query(
    "insert into articles(title,body) values ('VPN setup','Use the VPN client')",
  );
  const token = await new SignJWT({ serviceurl: origin + "/" })
    .setProtectedHeader({ alg: "RS256", kid: "dev" })
    .setIssuer("https://api.botframework.com")
    .setAudience(id)
    .setNotBefore("0s")
    .setExpirationTime("1h")
    .sign(privateKey);
  const send = async (
    text: string,
    key: string,
    extra: object = {},
    auth = token,
  ) => {
    const r = await app.inject({
      url: "/hooks/teams",
      method: "POST",
      headers: { authorization: "Bearer " + auth },
      payload: {
        text,
        type: "message",
        id: key,
        serviceUrl: origin + "/",
        from: { aadObjectId: oid },
        channelId: "msteams",
        conversation: { id: "c", conversationType: "personal" },
        channelData: { tenant: { id: tenant } },
        ...extra,
      },
    });
    return r.statusCode;
  };
  assert.equal(await send("ticket x", "0", {}, "invalid"), 401);
  assert.equal(
    await send("ticket x", "0", { serviceUrl: "https://example.org/" }),
    403,
  );
  assert.equal(
    await send("ticket x", "0", {
      channelData: { tenant: { id: crypto.randomUUID() } },
    }),
    403,
  );
  assert.equal(
    await send("ticket x", "0", {
      conversation: { id: "c", conversationType: "groupChat" },
    }),
    403,
  );
  assert.equal(await send("ticket VPN fails", "1"), 200);
  await db.query("update teams_inbox set attempts=8,retry_at=now()");
  await call("POST", "admin/teams/retry", {}, 401, user.sid);
  await call("POST", "admin/teams/retry", {}, 403, (await account()).sid);
  assert.equal((await call("GET", "assistant/status")).failed, 1);
  assert.equal((await call("POST", "admin/teams/retry", {})).queued, 1);
  assert.equal(await send("ticket VPN fails", "1"), 200);
  assert.equal(await send("ticket VPN fails", "1"), 200);
  assert.equal(messages.length, 1);
  const items = await call("GET", "tickets");
  assert.equal(items.length, 1);
  assert.equal(items[0].requester_id, user.id);
  assert.equal(
    await send(
      "VPN setup " + "x".repeat(2200) + " password: private-value",
      "sensitive",
    ),
    200,
  );
  assert.match(messages.at(-1)!, /Contact IT directly/);
  assert.doesNotMatch(JSON.stringify(messages), /private-value/);
  assert.equal(cards.length, 0);
  assert.equal((await db.query("select from teams_drafts")).rowCount, 0);
  assert.equal((await db.query("select from assistant_turns")).rowCount, 0);
  assert.equal(await send("VPN setup", "2"), 200);
  assert.match(messages.at(-1)!, /Use the VPN client/);
  assert.equal(await send("reply #" + items[0].id + " from phone", "3"), 200);
  assert.equal(
    (await call("GET", "tickets/" + items[0].id)).messages[0].body,
    "from phone",
  );
  const other = await call("POST", "tickets", {
    subject: "Other",
    body: "Private",
  });
  assert.equal(await send("reply #" + other.id + " wrong", "4"), 200);
  assert.equal((await call("GET", "tickets/" + other.id)).messages.length, 0);
  assert.equal(await send("my tickets", "5"), 200);
  assert.doesNotMatch(messages.at(-1)!, /Other/);
  const {
    rows: [device],
  } = await db.query(
    "insert into assets(tag,name,assigned_to) values('PC123','Laptop',$1) returning id",
    [user.id],
  );
  assert.equal(await send("VPN setup", "kb"), 200);
  const card = cards.at(-1)!;
  assert(card);
  assert.equal(
    card.body.find((f) => f.id === "device")?.choices?.[1].value,
    String(device.id),
  );
  const value = {
    ...card.actions[0].data,
    subject: "My VPN issue",
    handoff: { reason: "spoofed", sources: [{ id: 999 }] },
    device: String(device.id),
    notify: "true",
  };
  assert.equal(
    await send("", "cross", {
      conversation: { id: "d", conversationType: "personal" },
      value,
    }),
    200,
  );
  const otherOid = crypto.randomUUID();
  await db.query(
    "insert into directory_links(tenant,external_id,user_id,sso,managed) values($1,$2,$3,true,false)",
    [tenant, otherOid, (await account()).id],
  );
  assert.equal(
    await send("", "wrong-actor", { from: { aadObjectId: otherOid }, value }),
    200,
  );
  assert.equal((await call("GET", "tickets")).length, 2);
  assert.equal(
    await send("", "wrong-device", {
      value: { ...value, device: "2147483647" },
    }),
    200,
  );
  assert.match(messages.at(-1)!, /Device no longer available/);
  assert.deepEqual(
    await Promise.all([
      send("", "create", { value }),
      send("", "replay", { value }),
    ]),
    [200, 200],
  );
  const after = await call("GET", "tickets");
  assert.equal(after.length, 3);
  const ticket = after.find(
    (row: { subject: string }) => row.subject === "My VPN issue",
  );
  assert.equal(ticket.asset_id, device.id);
  assert.equal(ticket.body, "VPN setup");
  const handoffs = (
    await db.query(
      "select entity_id,actor,data from history where action='Assistant handoff'",
    )
  ).rows;
  assert.deepEqual(handoffs, [
    {
      entity_id: ticket.id,
      actor: user.id,
      data: {
        intent: "question",
        reason: "supported",
        sources: [{ id: 1, version: 1, line: 1 }],
      },
    },
  ]);
  const detail = await call("GET", "tickets/" + ticket.id);
  assert.deepEqual(
    detail.history.find(
      (h: { action: string }) => h.action === "Assistant handoff",
    )?.data,
    handoffs[0].data,
  );
  assert.doesNotMatch(JSON.stringify(card), /handoff|supported|sources/);
  const sendReply = (body: string, internal = false) =>
    call("POST", "tickets/" + ticket.id + "/messages", { body, internal });
  const opt = { id, tenant, secret: "simulated", loopback: origin };
  const count = messages.length;
  await sendReply("Private details", true);
  await deliver(db, opt);
  assert.equal(messages.length, count);
  await sendReply("Public update");
  await deliver(db, opt);
  assert.match(messages.at(-1)!, /Public update/);
  reject = true;
  const toEdit = await sendReply("Obsolete reply body");
  await deliver(db, opt);
  const queued = await db.query(
    "select response from teams_inbox where reply_id=$1",
    [toEdit.id],
  );
  assert.doesNotMatch(queued.rows[0].response, /Obsolete/);
  await db.query("update messages set body='Redacted' where id=$1", [
    toEdit.id,
  ]);
  await db.query("update teams_inbox set retry_at=now() where reply_id=$1", [
    toEdit.id,
  ]);
  await deliver(db, opt);
  assert.match(messages.at(-1)!, /Redacted/);
  assert.doesNotMatch(messages.at(-1)!, /Obsolete/);
  const madePrivate = await sendReply("Changed to private");
  duringAuth = async () => {
    await db.query("update messages set internal=true where id=$1", [
      madePrivate.id,
    ]);
  };
  const delivered = messages.length;
  await deliver(db, opt);
  assert.equal(messages.length, delivered);
  assert.equal(
    (
      await db.query("select response from teams_inbox where reply_id=$1", [
        madePrivate.id,
      ])
    ).rows[0].response,
    null,
  );
  await sendReply("Awaiting delivery");
  assert.equal(await send("stop #" + ticket.id, "mute"), 200);
  const muted = messages.length;
  await sendReply("No more pings");
  await deliver(db, opt);
  assert.equal(messages.length, muted);
  assert.equal(await send("VPN setup", "kb-expire"), 200);
  const expired = { ...value, ...cards.at(-1)!.actions[0].data };
  await db.query("update teams_drafts set expires=now()-interval '1 minute'");
  assert.equal(await send("", "late-confirm", { value: expired }), 200);
  assert.match(messages.at(-1)!, /Card expired/);
  assert.equal((await call("GET", "tickets")).length, 3);
  assert.equal(await send("VPN error X999", "unmatched"), 200);
  assert.equal(
    await send("", "unmatched-confirm", {
      value: { ...cards.at(-1)!.actions[0].data, subject: "Review incident" },
    }),
    200,
  );
  assert.deepEqual(
    (
      await db.query(
        "select data from history where action='Assistant handoff' order by id desc limit 1",
      )
    ).rows[0].data,
    { intent: "incident", reason: "weak_evidence", sources: [] },
  );
  await db.query("update service_desks set knowledge=false where id=1");
  const cardCount = cards.length;
  assert.equal(
    await send("我的密碼是private-value", "disabled-sensitive"),
    200,
  );
  assert.equal(cards.length, cardCount);
  assert.match(messages.at(-1)!, /Contact IT directly/);
  assert.equal(await send("VPN setup", "disabled"), 200);
  assert.doesNotMatch(messages.at(-1)!, /VPN client|KB #/);
  assert.match(messages.at(-1)!, /ticket <issue>/);
  assert.equal(await send("my tickets", "disabled-list"), 200);
  assert.match(messages.at(-1)!, /My VPN issue/);
  await db.query("update users set active=false where id=$1", [user.id]);
  assert.equal(await send("ticket blocked", "6"), 403);
});

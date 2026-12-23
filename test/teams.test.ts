import { test } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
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
  let reject = true;
  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/keys") return res.end(JSON.stringify({ keys: [key] }));
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/token") {
      assert.equal(new URLSearchParams(body).get("client_secret"), "simulated");
      return res.end('{"access_token":"test"}');
    }
    assert.match(req.url!, /^\/v3\/conversations\/c\/activities\//);
    assert.equal(req.headers.authorization, "Bearer test");
    if (reject) {
      res.writeHead(503);
      reject = false;
    } else messages.push(JSON.parse(body).text);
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
  await db.query("update users set active=false where id=$1", [user.id]);
  assert.equal(await send("ticket blocked", "6"), 403);
});

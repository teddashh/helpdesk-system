import test from "node:test";
import assert from "node:assert/strict";
import { desk } from "./desk.js";

test("the live relay resolves the provisioned desk and enforces membership on every delivery", async (t) => {
  const token = crypto.randomUUID();
  const mail = "care@example.test";
  process.env.INBOUND_ADDRESS = "desk@example.org";
  process.env.INBOUND_TOKEN = token;
  const { app, db, account, call } = await desk(t);
  const person = await account();
  const team = await call(
    "POST",
    "desks",
    {
      name: "Customer care",
      prefix: "CS",
      template: "support",
      locale: "en",
      inventory: false,
      knowledge: true,
      mail,
      categories: ["Claims"],
    },
    201,
  );
  assert.equal(team.id, 2);
  const host = await app.listen({ host: "127.0.0.1", port: 0 });
  const receive = async () =>
    fetch(host + "/hooks/desks/2/mail", {
      method: "POST",
      headers: {
        "content-type": "message/rfc822",
        authorization: "Bearer " + token,
        "x-verified-sender": person.email,
        "x-verified-recipient": mail,
      },
      body: [
        "From: " + person.email,
        "To: " + mail,
        "Message-ID: <delivery@example.org>",
        "Subject: Delayed shipment",
        "",
        "Shipment inquiry",
      ].join("\r\n"),
    });
  assert.equal((await receive()).status, 403);
  const joined = await call("PUT", "desks/2/members", {
    email: person.email,
    role: "requester",
    version: team.version,
  });
  const first = await receive();
  assert.equal(first.status, 200);
  const id = (await first.json()).id;
  assert.equal((await (await receive()).json()).duplicate, true);
  const ticket = await app.inject({
    method: "GET",
    url: "/d/2/api/tickets/" + id,
    cookies: { sid: person.sid },
  });
  assert.equal(ticket.statusCode, 200);
  assert.equal(ticket.json().subject, "Delayed shipment");
  assert.equal(
    (await db.query("select count(*)::int n from tickets")).rows[0].n,
    0,
  );
  await db.query("update users set active=false where id=$1", [person.id]);
  assert.equal((await receive()).status, 403);
  await db.query("update users set active=true where id=$1", [person.id]);
  await call("PUT", "desks/2/members", {
    email: person.email,
    role: null,
    version: joined.version,
  });
  assert.equal((await receive()).status, 403);
});

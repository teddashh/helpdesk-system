import { test } from "node:test";
import assert from "node:assert/strict";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import { desk } from "./desk.js";

test("customer email links are scoped and single use; the portal only serves owned public replies and files", async (t) => {
  const received: string[] = [];
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["AUTH", "STARTTLS"],
    onData(stream, _session, done) {
      simpleParser(stream).then((m) => {
        received.push(m.text!);
        done();
      }, done);
    },
  });
  await new Promise<void>((ok) => smtp.listen(0, "127.0.0.1", ok));
  const address = smtp.server.address();
  assert.ok(address && typeof address === "object");
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(address.port),
    SMTP_FROM: "relay@example.test",
    PUBLIC_URL: "https://desk.example.test",
    PUBLIC_SUPPORT_DESKS: "2,3",
  });
  t.after(() => {
    smtp.close();
    for (const key of [
      "SMTP_HOST",
      "SMTP_PORT",
      "SMTP_FROM",
      "PUBLIC_URL",
      "PUBLIC_SUPPORT_DESKS",
    ])
      delete process.env[key];
  });
  const { app, call, db, account } = await desk(t);
  const data = {
    name: "Service",
    prefix: "CS",
    mail: "care@example.test",
    locale: "en",
    template: "support",
    inventory: false,
    knowledge: true,
    categories: [],
  };
  await call("POST", "desks", data, 201);
  await call(
    "POST",
    "desks",
    {
      ...data,
      name: "Recruiting",
      prefix: "HR",
      template: "hr",
      mail: "hr@example.test",
    },
    201,
  );
  const base = "/support/2";
  assert.equal((await app.inject("/support/1")).statusCode, 404);
  assert.equal((await app.inject("/support/3")).statusCode, 404);
  assert.equal((await app.inject(base)).json().prefix, "CS");
  const post = (path: string, payload: object, token?: string) =>
    app.inject({
      url: base + path,
      method: "POST",
      headers: token ? { authorization: "Bearer " + token } : {},
      payload,
    });
  const get = (path: string, token: string) =>
    app.inject({
      url: base + path,
      headers: { authorization: "Bearer " + token },
    });
  async function authenticate(email: string) {
    const r = await post("/access", { email });
    assert.equal(r.statusCode, 200);
    const code = received.at(-1)?.match(/#access=([\w-]+)/)?.[1];
    assert.ok(code);
    const sessions = await Promise.all([
      post("/session", { code }),
      post("/session", { code }),
    ]);
    assert.deepEqual(sessions.map((s) => s.statusCode).sort(), [200, 401]);
    return sessions.find((s) => s.statusCode === 200)!.json().token as string;
  }
  assert.equal(
    (await post("/access", { email: "desk@example.test" })).statusCode,
    200,
  );
  assert.equal(received.length, 0);
  const a = await authenticate("buyer@example.test"),
    b = await authenticate("another@example.test");
  assert.equal(
    (await post("/access", { email: "buyer@example.test" })).statusCode,
    200,
  );
  assert.equal(received.length, 2);
  const upload = {
    name: "bill.txt",
    base64: Buffer.from("invoice").toString("base64"),
  };
  assert.equal(
    (
      await post(
        "/tickets",
        { subject: "Order", body: "Question", files: [upload] },
        a,
      )
    ).statusCode,
    200,
  );
  assert.equal((await get("/tickets", a)).json().length, 1);
  assert.equal((await get("/tickets", b)).json().length, 0);
  assert.equal((await get("/tickets/1", b)).statusCode, 404);
  assert.equal((await get("/files/1?position=1", a)).body, "invoice");
  assert.equal((await get("/files/1?position=1", b)).statusCode, 404);
  const scoped = (await app.desks.resolve(2)).db;
  await scoped.query(
    "insert into messages(author_id,ticket_id,body,internal,filename,attachment)values(1,1,'privileged',true,'staff.txt','secret'),(1,1,'Thank you',false,null,null)",
  );
  const result = await get("/tickets/1", a);
  assert.doesNotMatch(result.body, /privileged|staff.txt|desk@example.test/);
  assert.match(result.body, /Thank you/);
  assert.equal((await get("/files/2", a)).statusCode, 404);
  assert.equal(
    (await post("/tickets/1/messages", { version: 1, body: "reply" }, b))
      .statusCode,
    404,
  );
  assert.equal(
    (
      await post(
        "/tickets/1/messages",
        { version: 1, body: "reply", internal: true },
        a,
      )
    ).statusCode,
    400,
  );
  assert.equal(
    (await post("/tickets/1/messages", { version: 1, body: "reply" }, a))
      .statusCode,
    200,
  );
  assert.equal(
    (await db.query("select count(*)::int n from users")).rows[0].n,
    1,
  );
  assert.equal((await app.inject(base + "/forms")).statusCode, 401);
  assert.deepEqual((await get("/forms", a)).json(), []);
  const manager = await account("requester");
  await call("PUT", "desks/2/members", {
    email: manager.email,
    role: "admin",
    version: 1,
  });
  const guide = {
    title: "Returns",
    body: "Use the prepaid label.",
    internal: false,
  };
  const publish = (data: object, id?: number) =>
    app.inject({
      url: "/d/2/api/articles" + (id ? "/" + id : ""),
      method: id ? "PUT" : "POST",
      cookies: { sid: manager.sid },
      payload: { ...guide, ...data },
    });
  const find = () => post("/assistant", { question: "Returns" }, a);
  assert.equal(
    (await post("/assistant", { question: "Returns" })).statusCode,
    401,
  );
  assert.equal(
    (await publish({ internal: true, external: true })).statusCode,
    400,
  );
  assert.equal(
    (await publish({ external: true, stage: "draft" })).statusCode,
    400,
  );
  const article = (await publish({})).json();
  assert.equal((await find()).json().sources.length, 0);
  assert.equal(
    (await publish({ external: true, version: 1 }, article.id)).statusCode,
    200,
  );
  assert.equal((await find()).json().answer, guide.body);
  assert.equal((await publish({ version: 2 }, article.id)).statusCode, 200);
  assert.equal((await find()).json().sources.length, 0);
  assert.equal(
    (await scoped.query("select * from assistant_turns")).rowCount,
    0,
  );
  const save = (published: boolean, version: number) =>
    app.inject({
      url: "/d/2/api/portal/catalog/2",
      method: "PUT",
      cookies: { sid: manager.sid },
      payload: {
        version,
        name: "Return",
        published,
        external: true,
        description: "Request a return",
        fields: [
          {
            title: "Option",
            kind: "select",
            choices: ["Return", "Exchange"],
            required: true,
          },
        ],
      },
    });
  assert.equal((await save(true, 1)).statusCode, 200);
  const editor = await account("requester");
  await call("PUT", "desks/2/members", {
    email: editor.email,
    role: "agent",
    version: 2,
  });
  await scoped.query("insert into portal_grants(user_id,grants)values($1,$2)", [
    editor.id,
    {
      catalog: true,
      knowledge: false,
      directory: false,
      approval: false,
      feedback: false,
    },
  ]);
  const fields = [
    { title: "Private", kind: "text", required: true, choices: [] },
  ];
  const draft = {
    fields,
    published: true,
    description: "Private",
    name: "Other request",
  };
  const restricted = await app.inject({
    method: "PUT",
    url: "/d/2/api/portal/catalog/2",
    cookies: { sid: editor.sid },
    payload: { ...draft, version: 2 },
  });
  assert.equal(restricted.statusCode, 403);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/d/2/api/portal/catalog",
        cookies: { sid: editor.sid },
        payload: { ...draft, external: true },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/d/2/api/portal/catalog",
        cookies: { sid: editor.sid },
        payload: draft,
      })
    ).statusCode,
    200,
  );
  await call("POST", "portal/catalog", { ...draft, external: true }, 403);
  const formList = (await get("/forms", a)).json();
  assert.equal(formList.length, 1);
  assert.equal(formList[0].name, "Return");
  const path = "/forms/2/submit";
  assert.equal(
    (await post(path, { version: 2, answers: ["Other"] }, a)).statusCode,
    400,
  );
  const formSubmission = await post(
    path,
    { version: 2, answers: ["Exchange"], files: [upload] },
    a,
  );
  assert.equal(formSubmission.statusCode, 200);
  const request = (await get("/tickets/" + formSubmission.json().id, a)).json();
  assert.equal(request.body, "Option — Exchange");
  assert.equal(request.messages[0].files[0].filename, upload.name);
  assert.equal((await save(false, 2)).statusCode, 200);
  assert.deepEqual((await get("/forms", a)).json(), []);
  assert.equal(
    (await post(path, { version: 2, answers: ["Exchange"] }, a)).statusCode,
    409,
  );
  assert.equal(
    (
      await app.inject({
        method: "DELETE",
        url: base + "/session",
        headers: { authorization: "Bearer " + a },
      })
    ).statusCode,
    200,
  );
  assert.equal((await get("/tickets", a)).statusCode, 401);
  await scoped.query(
    "update customer_sessions set expires_at=now()-interval '1 minute'",
  );
  assert.equal((await get("/tickets", b)).statusCode, 401);
  await post("/access", { email: "late@example.test" });
  const expired = received.at(-1)?.match(/#access=([\w-]+)/)?.[1];
  assert.ok(expired);
  await scoped.query(
    "update customer_links set issued_at=now()-interval '16 minutes'",
  );
  assert.equal((await post("/session", { code: expired })).statusCode, 401);
  delete process.env.PUBLIC_SUPPORT_DESKS;
  assert.equal((await get("/tickets", b)).statusCode, 404);
});

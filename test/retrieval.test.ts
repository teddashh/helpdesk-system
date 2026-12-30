import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { reciprocalRankFusion, retrieve } from "../server/retrieval.js";
import { desk } from "./desk.js";

test("reciprocal rank fusion rewards agreement while retaining single-channel candidates", () => {
  assert.deepEqual(reciprocalRankFusion([1, 2, 3], [4, 2]), [2, 1, 4, 3]);
});

test("English and Traditional Chinese share local vector dimensions across public guides only", async (t) => {
  const { db } = await desk(t);
  await db.query(`insert into articles(title,body,external) values
    ('Printer setup','Select the office queue.',true),
    ('密碼重設','開啟帳戶設定。',true),
    ('印表機設定','Employees only',false),
    ('VPN setup','Install the client.',true),
    ('Display connection','Check cable and power.',true)`);
  await db.query(`insert into articles(title,body,stage,internal) values
    ('印表機設定','Draft','draft',false),
    ('印表機設定','Private','published',true)`);
  assert.equal(
    (await retrieve(db, "How do I set up the VPN?", "external")).answer,
    "Install the client.",
  );
  const chinese = await retrieve(db, "請問如何設定印表機？", "external");
  assert.equal(chinese.answer, "Select the office queue.");
  assert.equal(chinese.sources.length, 1);
  assert.equal(chinese.sources[0].snippet, chinese.answer);
  assert.equal(
    (await retrieve(db, "How do I reset my password?", "external")).answer,
    "開啟帳戶設定。",
  );
  assert.equal(
    (await retrieve(db, "印表機設定", "staff")).answer,
    "Employees only",
  );
  assert.equal(
    (
      await retrieve(
        db,
        "Display fails to wake 390 After undocking and reconnecting.",
        "external",
      )
    ).answer,
    "Check cable and power.",
  );
  for (const query of [
    "VPN error E90984",
    "VPN setup error 404",
    "VPN refund",
    "What does VPN setup cost?",
    "zebras setup",
    "VPN可以退款嗎",
    "What about mornings?",
  ]) {
    const reply = await retrieve(db, query, "external", ["VPN setup"]);
    assert.equal(reply.reason, "weak_evidence", query);
    assert.equal(reply.handoff, true);
    assert.deepEqual(reply.sources, []);
  }
  assert.equal(
    (await retrieve(db, "VPN fails", "external")).intent,
    "incident",
  );
  assert.equal(
    (await retrieve(db, "我需要重設密碼", "external")).intent,
    "request",
  );
  assert.equal(
    (await retrieve(db, "請轉人工客服", "external")).reason,
    "human_requested",
  );
  await db.query(
    "update articles set external=false where title='Printer setup'",
  );
  assert.equal((await retrieve(db, "列印", "external")).mode, "unmatched");
  assert.equal((await db.query("select * from assistant_turns")).rowCount, 0);
});

test("evidence gates precede model usage, quarantine unsupported output, and reject revoked sources", async (t) => {
  const { db, call } = await desk(t);
  const article = (
    await db.query(
      "insert into articles(title,body) values ('VPN setup','Install the client.') returning id",
    )
  ).rows[0];
  let sent = "";
  let output = "NO_MATCH",
    calls = 0,
    revoke = false;
  const server = createServer(async (_req, res) => {
    calls++;
    for await (const chunk of _req) sent += chunk;
    if (revoke)
      await db.query("update articles set internal=true where id=$1", [
        article.id,
      ]);
    res.end(JSON.stringify({ choices: [{ message: { content: output } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const config = {
    AI_BASE_URL: "http://127.0.0.1:" + address.port,
    AI_MODEL: "test",
    AI_KEY: "local-test",
  };
  const previous = Object.keys(config).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, config);
  t.after(() => {
    server.close();
    for (const [k, value] of previous) {
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    }
  });
  const thread = crypto.randomUUID();
  const ask = (question: string, status = 200) =>
    call("POST", "assistant", { question, thread }, status);
  assert.equal((await ask("VPN password: private-value")).reason, "sensitive");
  assert.equal((await ask("VPN live agent")).reason, "human_requested");
  assert.equal((await ask("VPN error X558")).reason, "weak_evidence");
  assert.equal((await ask("zebras")).reason, "no_evidence");
  assert.equal(calls, 0);
  const declined = await ask("What about VPN setup?");
  assert.doesNotMatch(sent, /private-value/);
  assert.equal(declined.reason, "provider_declined");
  assert.equal(declined.answer, "");
  assert.deepEqual(declined.sources, []);
  for (output of [
    "I created ticket #112",
    "Visit https://example.invalid",
    "Send me your password",
    "Install random software.",
  ]) {
    const refused = await ask("VPN setup");
    assert.equal(refused.reason, "unsafe_output");
    assert.equal(refused.mode, "article");
    assert.equal(refused.answer, "Install the client.");
  }
  output = "Install the client.";
  const accepted = await ask("VPN setup");
  assert.equal(accepted.mode, "generated");
  assert.equal(accepted.sources.length, 1);
  const turns = (
    await db.query(
      "select question,reason,intent,cited from assistant_turns order by id",
    )
  ).rows;
  assert.doesNotMatch(JSON.stringify(turns), /private-value/);
  assert.deepEqual(turns.at(-1).cited, [
    { id: article.id, version: 1, line: 1 },
  ]);
  assert.equal(turns.at(-1).reason, "supported");
  revoke = true;
  await ask("VPN setup", 409);
});

test("identical article IDs resolve against the active desk", async (t) => {
  const { db, app, call } = await desk(t);
  const second = await call(
    "POST",
    "desks",
    {
      name: "People Services",
      prefix: "HR",
      template: "hr",
      locale: "en",
      inventory: false,
      knowledge: true,
      mail: null,
      categories: ["Leave"],
    },
    201,
  );
  const other = (await app.desks.resolve(second.id)).db;
  const first = (
    await db.query(
      "insert into articles(title,body,external) values ('Zebra setup','First desk',true) returning id",
    )
  ).rows[0];
  await other.query(
    "insert into articles(id,title,body,external) values($1,'Zebra setup','Second desk',true)",
    [first.id],
  );
  const replies = await Promise.all(
    [db, other, db, other].map((pool) =>
      retrieve(pool, "Zebra setup", "external"),
    ),
  );
  assert.deepEqual(
    replies.map((reply) => reply.answer),
    ["First desk", "Second desk", "First desk", "Second desk"],
  );
});

test("long excerpts preserve the earliest full alias match and original Unicode offsets", async (t) => {
  const { db } = await desk(t);
  const filler = "📌 Review the guide before continuing.\n".repeat(95);
  const body =
    "Password policy.\n" +
    filler +
    "請重設密碼。 First match.\n" +
    filler +
    "Password reset. Later match.";
  await db.query(
    "insert into articles(title,body) values ('Password reset',$1)",
    [body],
  );
  const result = await retrieve(db, "password reset", "staff");
  const source = result.sources[0];
  assert.match(result.answer, /First match/);
  assert.doesNotMatch(result.answer, /Later match/);
  assert.equal(result.answer, body.slice(source.start, source.end));
  assert.equal(source.line, body.slice(0, source.start).split("\n").length);
});

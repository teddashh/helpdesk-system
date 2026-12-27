import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash, randomUUID, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportJWK, generateKeyPair, SignJWT, jwtVerify } from "jose";
import { desk } from "./desk.js";
import { chromium } from "@playwright/test";

test("Entra routes stay off without credentials", async (t) => {
  const { app } = await desk(t);
  assert.deepEqual((await app.inject("/auth/options")).json(), {
    entra: false,
  });
  assert.equal((await app.inject("/auth/entra/start")).statusCode, 404);
});
test("Entra code flow verifies browser binding, PKCE, tenant, membership, nonce and immutable admin identity", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "relay-oidc-"));
  t.after(() => rm(dir, { recursive: true }));
  const keyFile = join(dir, "key.pem"),
    certFile = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=SSO Test",
      "-days",
      "1",
      "-keyout",
      keyFile,
      "-out",
      certFile,
    ],
    { stdio: "ignore" },
  );
  const cert = new X509Certificate(await readFile(certFile));
  const tenant = randomUUID(),
    client = randomUUID(),
    adminOid = randomUUID(),
    other = randomUUID();
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: "test",
    alg: "RS256",
    use: "sig",
  };
  let host = "",
    challenges = new URLSearchParams(),
    overrides: Record<string, unknown> = {},
    exchanges = 0;
  const issuer = "https://login.microsoftonline.com/" + tenant + "/v2.0";
  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (host && req.url?.startsWith("/" + tenant + "/oauth2/v2.0/authorize?")) {
      challenges = new URL(req.url, authority).searchParams;
      assert.equal(challenges.get("client_id"), client);
      assert.equal(challenges.get("response_type"), "code");
      res.writeHead(302, {
        location:
          host +
          "/auth/entra/callback?code=one-use&state=" +
          challenges.get("state"),
      });
      res.end();
      return;
    }
    if (req.url === "/" + tenant + "/discovery/v2.0/keys") {
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    assert.equal(req.url, "/" + tenant + "/oauth2/v2.0/token");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const data = new URLSearchParams(raw);
    assert.equal(
      data.get("redirect_uri"),
      "https://desk.example.org/auth/entra/callback",
    );
    assert.equal(data.get("client_id"), client);
    assert.equal(data.get("code"), "one-use");
    assert.equal(
      createHash("sha256")
        .update(data.get("code_verifier")!)
        .digest("base64url"),
      challenges.get("code_challenge"),
    );
    const { protectedHeader } = await jwtVerify(
      data.get("client_assertion")!,
      cert.publicKey,
      {
        issuer: client,
        subject: client,
        audience: authority + req.url,
        algorithms: ["PS256"],
      },
    );
    assert.equal(
      protectedHeader["x5t#S256"],
      createHash("sha256").update(cert.raw).digest("base64url"),
    );
    exchanges++;
    const token = await new SignJWT({
      iss: issuer,
      sub: "test",
      aud: client,
      nonce: challenges.get("nonce"),
      tid: tenant,
      oid: adminOid,
      acct: "0",
      ver: "2.0",
      preferred_username: "staff@example.org",
      ...overrides,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuedAt()
      .setExpirationTime("3m")
      .sign(privateKey);
    res.end(JSON.stringify({ id_token: token }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const authority = "http://127.0.0.1:" + address.port;
  const { db, app, call } = await desk(t, {
    tenant,
    client,
    authority,
    keyFile,
    certFile,
    origin: "https://desk.example.org",
  });
  assert.deepEqual((await app.inject("/auth/options")).json(), { entra: true });
  await db.query(
    "insert into users(name,email,role) values ('Staff','staff@example.org','admin')",
  );
  await db.query(
    "insert into directory_links(tenant,external_id,user_id,managed,sso) values ($1,$2,2,false,true)",
    [tenant, adminOid],
  );
  async function start(query = "") {
    const login = await app.inject("/auth/entra/start" + query);
    assert.equal(login.statusCode, 302);
    challenges = new URL(login.headers.location!).searchParams;
    assert.equal(challenges.get("code_challenge_method"), "S256");
    assert.equal(challenges.get("scope"), "openid profile email");
    const cookie = login.cookies[0];
    assert.ok(cookie.secure && cookie.httpOnly);
    return {
      url: "/auth/entra/callback?code=one-use&state=" + challenges.get("state"),
      cookies: { [cookie.name]: cookie.value },
    };
  }
  for (const to of [
    "//third.party",
    "https://third.party",
    "tickets/%0A",
    "tickets/new?next=external",
    "settings",
    "tickets/../people",
  ]) {
    assert.equal(
      (await app.inject("/auth/entra/start?to=" + encodeURIComponent(to)))
        .statusCode,
      400,
    );
  }
  const attempt = await start();
  assert.equal((await app.inject(attempt.url)).headers.location, "/#sso-error");
  assert.equal(exchanges, 0);
  const success = await app.inject(attempt);
  assert.equal(success.headers.location, "/");
  const sid = success.cookies.find((x) => x.name === "sid")!.value;
  const me = await app.inject({ url: "/api/me", cookies: { sid } });
  assert.equal(me.json().role, "admin");
  assert.equal(me.json().sso, true);
  const add = await app.inject({
    url: "/api/users",
    method: "POST",
    cookies: { sid },
    payload: {
      name: "Agent",
      email: "agent@example.org",
      password: randomUUID(),
      role: "agent",
    },
  });
  assert.equal(add.statusCode, 200);
  const demote = await app.inject({
    url: "/api/users/1",
    method: "PATCH",
    cookies: { sid },
    payload: { version: 1, role: "agent" },
  });
  assert.equal(demote.statusCode, 409);
  await call(
    "PATCH",
    "users/2",
    { version: 1, password: randomUUID() },
    409,
    sid,
  );
  assert.equal((await app.inject(attempt)).headers.location, "/#sso-error");
  assert.equal(exchanges, 1);
  const deskFlow = await app.inject(await start("?desk=2&to=portal"));
  assert.equal(deskFlow.headers.location, "/?desk=2#portal");
  assert.equal(
    (await app.inject("/auth/entra/start?desk=2%2F%2Fexternal")).statusCode,
    400,
  );
  const linkedFlow = await start("?to=tickets%2Fnew");
  assert.equal(
    (await app.inject(linkedFlow)).headers.location,
    "/#tickets/new",
  );
  assert.equal((await app.inject(linkedFlow)).headers.location, "/#sso-error");
  for (const change of [
    { oid: other },
    { tid: randomUUID() },
    { acct: "1" },
    { nonce: "wrong" },
    { aud: randomUUID() },
    { iss: "https://untrusted.example" },
  ]) {
    overrides = change;
    const rejected = await app.inject(await start());
    assert.equal(rejected.headers.location, "/#sso-error");
    assert.ok(!rejected.cookies.some((x) => x.name === "sid"));
  }
  overrides = { oid: other, preferred_username: "new@example.org", acct: 0 };
  const first = await app.inject(await start());
  const fresh = first.cookies.find((x) => x.name === "sid")!.value;
  assert.equal(
    (await app.inject({ url: "/api/me", cookies: { sid: fresh } })).json().role,
    "requester",
  );
  const person = (
    await db.query(
      "insert into users(name,email,role) values('Import','legacy@example.org','requester') returning id",
    )
  ).rows[0];
  const path = "users/" + person.id + "/entra";
  const link = {
    version: 1,
    objectId: randomUUID(),
    email: "legacy@example.org",
  };
  await call("POST", path, link, 403, fresh);
  await call("POST", path, { ...link, email: "unknown@example.org" }, 409, sid);
  await call("POST", path, { ...link, objectId: adminOid }, 409, sid);
  await call(
    "POST",
    "users/1/entra",
    { ...link, email: "desk@example.test" },
    409,
    sid,
  );
  await call("POST", path, link, 200, sid);
  await call(
    "POST",
    path,
    { ...link, version: 2, objectId: randomUUID() },
    409,
    sid,
  );
  overrides = { oid: link.objectId, preferred_username: link.email };
  const linked = await app.inject(await start());
  const linkedSid = linked.cookies.find((x) => x.name === "sid")!.value;
  assert.equal(
    (await call("GET", "me", undefined, 200, linkedSid)).id,
    person.id,
  );
  await db.query("update directory_links set tenant=$1 where user_id=$2", [
    randomUUID(),
    person.id,
  ]);
  await call("GET", "me", undefined, 401, linkedSid);
  overrides = { oid: other, preferred_username: "new@example.org", acct: 0 };
  await db.query("update users set active=false where email='new@example.org'");
  assert.equal(
    (await app.inject(await start())).headers.location,
    "/#sso-error",
  );
  assert.equal(
    (await app.inject({ url: "/api/me", cookies: { sid: fresh } })).statusCode,
    401,
  );
  if (process.env.ENTRA_BROWSER === "1") {
    host = await app.listen({ host: "127.0.0.1", port: 0 });
    const browser = await chromium.launch();
    try {
      await db.query(
        "insert into users(name,email,role) values('Imported','imported@example.org','requester')",
      );
      overrides = {};
      const launch = await browser.newPage();
      launch.setDefaultTimeout(12000);
      await launch.goto(host + "/?launch=new");
      await launch.waitForURL(host + "/#tickets/new");
      await launch.locator("input[name=subject]").waitFor();
      const before = exchanges;
      await launch.goto(host + "/?launch=services");
      await launch.locator(".portal-tabs").waitFor();
      assert.equal(before, exchanges);
      await launch.close();
      for (const width of [1440, 390]) {
        const page = await browser.newPage({
          viewport: { width, height: 900 },
        });
        page.setDefaultTimeout(7000);
        await page.goto(host);
        if (width === 390)
          await page.getByRole("button", { name: "繁中" }).click();
        const login = page.getByRole("link", {
          name:
            width === 390 ? "使用 Microsoft 登入" : "Sign in with Microsoft",
        });
        await login.waitFor();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        );
        overrides = { acct: "1" };
        await login.click();
        await page.getByRole("alert").waitFor();
        overrides = {};
        await login.click();
        await page
          .getByRole("heading", { name: /Tickets|工單/ })
          .first()
          .waitFor();
        await page.goto(host + "/#account");
        await page.getByText(/Microsoft Entra/).waitFor();
        assert.equal(await page.locator("input[type=password]").count(), 0);
        await page.goto(host + "/#people");
        if (width === 1440) {
          const imported = page
            .getByRole("row")
            .filter({ hasText: "imported@example.org" });
          await imported
            .getByRole("button", { name: "Link Microsoft SSO" })
            .click();
          const dialog = page.locator("dialog");
          await dialog.locator("input[name=objectId]").fill(randomUUID());
          await dialog
            .locator("input[name=email]")
            .fill("imported@example.org");
          await dialog.locator("button[type=submit]").click();
          await dialog.waitFor({ state: "hidden" });
          await imported
            .locator("span.badge")
            .filter({ hasText: "Microsoft SSO" })
            .waitFor();
        }
        const row = page
          .getByRole("row")
          .filter({ hasText: "staff@example.org" });
        await row.getByText("Microsoft SSO").waitFor();
        await row.getByRole("button").click();
        await page.locator("dialog").waitFor();
        assert.equal(
          await page.locator("dialog input[type=password]").count(),
          0,
        );
        await page.close();
        t.diagnostic(
          "Microsoft SSO login and administrator controls at " + width + "px",
        );
      }
    } finally {
      await browser.close();
    }
  }
});

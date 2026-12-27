import type { FastifyInstance } from "fastify";
import {
  createHash,
  createPrivateKey,
  randomBytes,
  randomUUID,
  X509Certificate,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import type { Pool } from "pg";
import { z } from "zod";
import { audit, issueSession } from "./auth.js";
import { transaction, fail } from "./db.js";

const microsoft = "https://login.microsoftonline.com";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");
const guid = z.guid().toLowerCase();
const identity = z.object({
  tid: guid,
  oid: guid,
  nonce: z.string(),
  sub: z.string().min(1),
  ver: z.literal("2.0"),
  acct: z.union([z.literal("0"), z.literal(0)]),
  preferred_username: z.string().optional(),
  name: z.string().optional(),
});
type Identity = z.infer<typeof identity>;
export interface EntraOptions {
  tenant: string;
  client: string;
  origin: string;
  keyFile: string;
  certFile: string;
  authority?: string;
}
export function entraConfig(): EntraOptions | undefined {
  const {
    ENTRA_TENANT_ID: tenant,
    ENTRA_CLIENT_ID: client,
    PUBLIC_URL: origin,
  } = process.env;
  if (!tenant && !client) return;
  if (!tenant || !client || !origin)
    throw new Error(
      "Set ENTRA_TENANT_ID, ENTRA_CLIENT_ID and PUBLIC_URL together",
    );
  return {
    tenant,
    client,
    origin,
    keyFile: process.env.ENTRA_KEY_FILE || "/run/entra/client.key",
    certFile: process.env.ENTRA_CERT_FILE || "/run/entra/client.crt",
  };
}
async function signIn(db: Pool, profile: Identity) {
  return transaction(db, async (tx) => {
    await tx.query("select pg_advisory_xact_lock(739401)");
    const { tid, oid } = profile;
    const existing = (
      await tx.query(
        "select u.id,u.active,u.role,u.password is null as passwordless,d.sso,d.managed from directory_links d join users u on u.id=d.user_id where d.tenant=$1 and d.external_id=$2 for update of u,d",
        [tid, oid],
      )
    ).rows[0];
    let id: number;
    if (existing) {
      if (
        !existing.active ||
        !existing.passwordless ||
        !(existing.sso || (existing.managed && existing.role === "requester"))
      )
        fail(403, "Account is not enabled for Entra");
      id = existing.id;
      if (!existing.sso)
        await tx.query("update directory_links set sso=true where user_id=$1", [
          id,
        ]);
    } else {
      const email = z
        .email()
        .max(254)
        .toLowerCase()
        .parse(profile.preferred_username);
      // An email is a contact address, never authority to take over a local account.
      const user = await tx.query(
        "insert into users(name,email,role) select $1,$2,'requester' where not exists(select 1 from users where lower(email)=$2) on conflict do nothing returning id",
        [profile.name?.trim().slice(0, 150) || email, email],
      );
      if (!user.rowCount) fail(403, "This address belongs to another account");
      id = user.rows[0].id;
      await tx.query(
        "insert into directory_links(tenant,external_id,user_id,managed,sso) values($1,$2,$3,true,true)",
        [tid, oid, id],
      );
      await audit(tx, "user", id, id, "Provisioned Microsoft Entra requester");
    }
    const session = await issueSession(tx, id);
    await audit(tx, "user", id, id, "Microsoft Entra login");
    return session;
  });
}
export function entraRoutes(
  app: FastifyInstance,
  db: Pool,
  options?: EntraOptions,
) {
  app.get("/auth/options", async (_req, reply) =>
    reply.header("Cache-Control", "no-store").send({ entra: !!options }),
  );
  if (!options) return;
  const { origin, authority = microsoft } = options;
  if (authority !== microsoft && !/^http:\/\/127\.0\.0\.1:\d+$/.test(authority))
    throw new Error("Invalid identity endpoint");
  const tenant = guid.parse(options.tenant),
    client = guid.parse(options.client);
  if (new URL(origin).origin !== origin || !origin.startsWith("https://"))
    throw new Error("Set PUBLIC_URL to the HTTPS origin");
  const endpoint = authority + "/" + tenant,
    token = endpoint + "/oauth2/v2.0/token",
    redirect = origin + "/auth/entra/callback";
  const cert = new X509Certificate(readFileSync(options.certFile)),
    key = createPrivateKey(readFileSync(options.keyFile));
  if (
    !cert.checkPrivateKey(key) ||
    Date.parse(cert.validTo) <= Date.now() ||
    Date.parse(cert.validFrom) > Date.now()
  )
    throw new Error("Check the Entra certificate and private key");
  const keys = createRemoteJWKSet(new URL(endpoint + "/discovery/v2.0/keys"), {
    timeoutDuration: 7000,
  });
  const cookie = "__Host-relay-entra";
  const config = { rateLimit: { max: 40, timeWindow: "1 minute" } };
  app.get("/auth/entra/start", { config }, async (req, reply) => {
    const { to, desk } = z
      .strictObject({
        desk: z.coerce.number().int().min(2).max(999999999).optional(),
        to: z
          .string()
          .regex(
            /^(?:tickets(?:\/(?:new|[1-9]\d{0,8}))?|assets(?:\/[1-9]\d{0,8})?|articles(?:\/[1-9]\d{0,8})?|portal)$/,
          )
          .optional(),
      })
      .parse(req.query);
    const state = random(),
      browser = random(),
      nonce = random(),
      verifier = random();
    await db.query("delete from entra_flows where expires<=now()");
    await db.query(
      "insert into entra_flows(state_hash,browser_hash,nonce,verifier,destination,desk_id) values($1,$2,$3,$4,$5,$6)",
      [hash(state), hash(browser), nonce, verifier, to ?? null, desk ?? null],
    );
    const params = new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: "code",
      prompt: "select_account",
      response_mode: "query",
      scope: "openid profile email",
      state,
      nonce,
      code_challenge: hash(verifier),
      code_challenge_method: "S256",
    });
    return reply
      .header("Cache-Control", "no-store")
      .setCookie(cookie, browser, {
        path: "/",
        sameSite: "lax",
        httpOnly: true,
        secure: true,
        maxAge: 600,
      })
      .redirect(endpoint + "/oauth2/v2.0/authorize?" + params);
  });
  app.get("/auth/entra/callback", { config }, async (req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    let stage = "state";
    try {
      const { state, code } = z
        .object({
          state: z.string().length(43),
          code: z.string().min(1).max(12000),
        })
        .parse(req.query);
      const flow = (
        await db.query<{
          nonce: string;
          verifier: string;
          destination: string | null;
          desk_id: number | null;
        }>(
          "delete from entra_flows where state_hash=$1 and browser_hash=$2 and expires>now() returning nonce,verifier,destination,desk_id",
          [hash(state), hash(req.cookies[cookie] || "")],
        )
      ).rows[0];
      if (!flow) throw new Error("Invalid flow");
      reply.clearCookie(cookie, {
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
      });
      stage = "exchange";
      const assertion = await new SignJWT({})
        .setProtectedHeader({
          alg: "PS256",
          typ: "JWT",
          "x5t#S256": hash(cert.raw),
        })
        .setIssuer(client)
        .setSubject(client)
        .setAudience(token)
        .setIssuedAt()
        .setJti(randomUUID())
        .setExpirationTime("3m")
        .sign(key);
      const response = await fetch(token, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        body: new URLSearchParams({
          client_id: client,
          code,
          grant_type: "authorization_code",
          redirect_uri: redirect,
          code_verifier: flow.verifier,
          client_assertion: assertion,
          client_assertion_type:
            "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Code rejected");
      }
      const result = z
        .object({ id_token: z.string() })
        .parse(await response.json());
      stage = "validation";
      const { payload } = await jwtVerify(result.id_token, keys, {
        algorithms: ["RS256"],
        issuer: microsoft + "/" + tenant + "/v2.0",
        audience: client,
        requiredClaims: ["exp", "iat"],
        maxTokenAge: "10m",
        clockTolerance: 30,
      });
      const profile = identity.parse(payload);
      if (profile.nonce !== flow.nonce || profile.tid !== tenant)
        throw new Error("Wrong identity");
      stage = "account";
      const sid = await signIn(db, profile);
      return reply
        .setCookie("sid", sid, {
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          maxAge: 43200,
        })
        .redirect(
          (flow.desk_id ? "/?desk=" + flow.desk_id : "/") +
            (flow.destination ? "#" + flow.destination : ""),
        );
    } catch {
      console.warn("Entra sign-in failed", stage, req.id);
      return reply.redirect("/#sso-error");
    }
  });
}

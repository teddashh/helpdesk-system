# Relay Desk

[繁體中文](README.zh-TW.md) · [Interactive screen tour](https://teddashh.github.io/helpdesk-system/) · [Snipe-IT migration](docs/migration.md)

Relay Desk is a self-hosted helpdesk and IT inventory for one organization. Open a ticket from an assigned laptop, reply to its owner and find the conversation again in the asset history. The application and documentation support English and Traditional Chinese.

![The ticket queue links each request to its asset](site/inbox-en.png)

## Start with Docker Compose

1. Install Git, OpenSSL, Docker and Docker Compose. Check out the main branch on Linux or macOS.

   ```sh
   git clone --branch main https://github.com/teddashh/helpdesk-system.git
   cd helpdesk-system
   ```

2. Run `./scripts/setup.sh`. It generates random credentials in a private `.env` on first use, builds the containers and waits for health checks. The first build needs internet access.
3. Open [Relay Desk](http://127.0.0.1:3410) on the same host. Use `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`, then change the password in **My account**. Add accounts in **People**. The installer adds no sample records.

Check readiness with `curl -fsS http://127.0.0.1:3410/healthz`. To stop while keeping data, run `docker compose down`. Restart with `docker compose up -d --wait`. Removing the database volume deletes all application data.

## Work with tickets and inventory

| Area | Actions |
| --- | --- |
| Service portal | Publish forms with required fields and choices. Employees can submit a ticket, request equipment, withdraw a pending request, sign for issued devices, reopen a ticket and rate completed work. |
| Inbox | Review a queue alongside conversations, requester history and equipment. Filter and page on the server. Assign batches or change priorities together. Stale selections return HTTP 409 without partial changes. |
| Agent workspace | Keep up to 12 open tabs, see other editors, insert articles and run macros. Public and internal drafts stay separate in this browser tab. Attach one file up to 5 MiB per reply. Link cases, split a reply or merge eligible local tickets for the same requester. |
| Automation | Configure office hours, time zone, weekdays, holidays, first response and resolution targets. Pause clocks on Pending if selected. Route matching cases to individual agents or the least busy team member. Escalate overdue or unanswered work. |
| Assets | Check hardware, licenses, components, accessories and consumables in or out. Track license seat numbers, maintenance dates, files, warranties, expiry, stock thresholds and straight-line depreciation. Consumable issues are permanent. |
| Inventory administration | Manage manufacturers, suppliers, models and custom fields. Run batch audits and location or category changes. Print QR labels and export filtered CSV. Review equipment requests separately from the applicant. |
| Knowledge and reporting | Publish, restore and archive articles. Collect helpfulness votes. Inspect SLA results, workload, satisfaction and manually classified equipment failures. Export workload CSV. |
| Administration | Set roles, service permissions, organization paths and employee assignments. Inspect connector runs, conflicts and failed email. Retry notifications and pause, resume or trigger configured integrations. |

**First workflow.** In People, add a requester. Create hardware in Assets and publish it under Service portal → Equipment. In a separate browser session, request it as the employee. Approve it as staff, then sign the receipt as the employee. Open a ticket against the device and reply from Inbox. Use **?** for shortcuts.

Staff can see organization-wide records. Internal notes and their files are restricted to staff. A public reply can reopen a case. Deadlines default to continuous time until you set a calendar. When upgrading, unresolved cases without an earlier public staff response receive a first-response window starting at upgrade. Existing resolution deadlines are preserved.

## Microsoft Entra sign-in

1. Register a single-tenant **Web** application with the exact redirect URI `https://desk.example.org/auth/entra/callback`, replacing the origin with your own. Add the [optional ID token claim](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference) `acct`. Leave implicit flows off. The app requests `openid profile email`.
2. Upload the public RSA certificate to Entra. Put the matching PEM files `client.crt` and `client.key` in a dedicated directory outside the repository. Restrict access to the app container user (UID 1000). Set `ENTRA_CERT_DIR` to the absolute directory path, `PUBLIC_URL` to the HTTPS origin, and `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID` to the directory and application IDs in `.env`. Run `docker compose up -d --build --wait app`. Check `/auth/options` for `{"entra":true}`. Rotate the certificate before expiration and recreate the app.
3. Sign in with a member account. New members start as requesters. A local administrator can verify the account in **People** and change the role. Keep an active local administrator for recovery.

Relay Desk checks the tenant and object ID. A matching email alone never grants access to existing records. For an imported active requester without a password, use **People → Link Microsoft SSO** after independently verifying the employee's Entra user object ID. Re-enter the requester email and check the SSO badge. Password changes for linked accounts take place in Microsoft. Signing out ends the local session. Deactivate an account in **People** to revoke desk sessions immediately.

## Email intake

Configure a trusted relay that verifies the sender and replaces any client-supplied verification header. Set `INBOUND_ADDRESS` and a random `INBOUND_TOKEN` of at least 32 characters in the app environment. Leave both empty to disable intake. Send raw MIME over HTTPS with a unique Message-ID. The verified sender must match an active account and the From address. The receiver uses message references to thread replies and deduplicates retries. Limit each request to 10 MiB, up to ten files of 5 MiB each. Use a single intake path per mailbox.

```sh
curl --fail-with-body "$PUBLIC_URL/hooks/mail" \
  -H "Authorization: Bearer $INBOUND_TOKEN" \
  -H "X-Verified-Sender: $VERIFIED_SENDER" \
  -H 'Content-Type: message/rfc822' --data-binary @message.eml
```

## Components and data

```mermaid
flowchart LR
  UI[React portal] -->|HTTP session| API[Fastify]
  Entra[Microsoft Entra] <-->|Optional OIDC| API
  API <-->|Tickets, accounts, stock, attachments| DB[(PostgreSQL)]
  Relay[Verified MIME relay] --> API
  API <--> Redis
  API -->|Server-sent events| UI
  DB --> Outbox[Mail worker]
  Outbox -->|Optional| SMTP
  Snapshot[Read-only MySQL snapshot] --> Import[Import CLI] --> DB
```

PostgreSQL holds the authoritative records. Redis broadcasts refresh signals. The app rechecks the session on API requests. Admins and agents have organization-wide access. Each installation needs its own database and Redis instance.

## Configuration and operations

Copy settings from [the example](.env.example) when provisioning manually. Use a URL-safe random database password. Compose generates the internal database and Redis URLs. Bootstrap credentials only initialize the first administrator. Editing them later does not rotate a stored password.

| Variable | Use |
| --- | --- |
| `APP_PORT` | Loopback port, default 3410. |
| `PUBLIC_URL` | Set the exact HTTPS origin without a trailing slash behind a reverse proxy. Preserve the Host header and disable buffering for `/api/events`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD` | Optional outbound mail. For example, use `smtp.example.org`, port 587 and `desk@example.org`. Remote servers require TLS. Eight failed attempts leave the job visible in Settings. |
| `SNIPE_MYSQL_URL`, `SNIPE_PREFIX`, `SNIPE_CUSTOM_FIELDS` | Supply only to the import process. [Preview the import](docs/migration.md) on a restored snapshot first. |

A signed-in browser can call the API on the same origin. This creates a real request.

```js
const response = await fetch('/api/tickets', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ subject: 'External display', body: 'No signal after docking', priority: 'High' })
})
console.log(response.status, await response.json())
```

Keep backups outside the repository on encrypted storage. Test restores against a separate database. This example uses a new database named `recovery_test` and requires that name to be unused.

```sh
umask 077
docker compose exec -T db pg_dump -U helpdesk -Fc helpdesk > relay.dump
docker compose exec -T db createdb -U helpdesk recovery_test
docker compose exec -T db pg_restore -U helpdesk -e -d recovery_test < relay.dump
```

## Verification

With Node.js 24, PostgreSQL 17, Redis 7 and MariaDB 11.4, point the following URLs at disposable local test databases. Use your own test credentials. The suite runs an isolated SMTP server and exercises real database transactions. The browser suite starts its own application process.

```sh
export TEST_DATABASE_URL=postgres://postgres:local-test@127.0.0.1:5432/relay_test
export TEST_MYSQL_URL=mysql://root:local-test@127.0.0.1:3306/inventory_test
export REDIS_URL=redis://127.0.0.1:6379
npm ci
npx playwright install --with-deps chromium
npm run check && npm run browser && npm run browser:entra && npm run browser:portal && npm run browser:stock
npm run test:site
npm run benchmark
```

The core suite passed 38 tests plus the browser workflows. The Microsoft sign-in test runs a local authorization server with signed tokens and a temporary OpenSSL certificate. The authenticated Linux loopback run started with 500 tickets and 500 assets. For the two paginated requests it used 10,000 records in each table and returned 25 at a time. It measured sequential HTTP requests through JSON decoding, with ten warm-ups and 100 measured requests per endpoint. The create path includes the transaction and audit record. These are shared development host timings without external mail or WAN latency.

| Endpoint | p50 | p95 |
| --- | ---: | ---: |
| GET /api/tickets | 13.86 ms | 17.55 ms |
| GET /api/assets | 9.98 ms | 13.71 ms |
| POST /api/tickets | 4.39 ms | 7.11 ms |
| GET /api/tickets/page?size=25 | 4.93 ms | 7.64 ms |
| GET /api/assets/page?size=25 | 6.31 ms | 9.32 ms |

[MIT license](LICENSE). The [migration guide](docs/migration.md) lists supported tables and exclusions. Relay Desk has its own schema and does not run Snipe-IT plugins.

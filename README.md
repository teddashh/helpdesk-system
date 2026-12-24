# Relay Desk

[繁體中文](README.zh-TW.md) · [Interactive screen tour](https://teddashh.github.io/helpdesk-system/) · [Snipe-IT migration](docs/migration.md)

Relay Desk is a self-hosted helpdesk and IT inventory for one organization. Open a ticket from an assigned laptop, reply to its owner and find the conversation again in the asset history. The application and documentation support English and Traditional Chinese.

![License assignments alongside the conversation](site/inbox-en.png)

## v0.2.0 · Work from the ticket

Open **Devices**, **Licenses** or **Requester history** beside a draft in a ticket or the inbox. Check custody, service status, holds and any imported management observations. Linking a device rechecks the ticket revision, device revision and current custody. Refresh on a conflict.

Administrators can copy direct URLs from **Settings → Delivery & sync** for the web or SharePoint Quick Links. Use `/?launch=new` for a request and `/?launch=tickets` for the queue. The other destinations are `services`, `equipment` and `knowledge`. Microsoft sign-in returns to the selected destination. Both entry points use the same database and permissions. The settings view shows the configured services, worker heartbeat when present and source mapping counts.

**Upgrade note.** Back up the database first. The [Snipe-IT importer](docs/migration.md) now requires a reviewed preview fingerprint on apply. Changed source data, target drift and unresolved reconciliation differences block the import.

## Start with Docker Compose

1. Install Git, OpenSSL, Docker and Docker Compose. Check out the release on Linux or macOS.

   ```sh
   git clone --branch v0.2.0 https://github.com/teddashh/helpdesk-system.git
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

## From a question to a resolution

Employees start at **My tickets → New ticket**. Enter the problem, check **Ask knowledge base**, attach a file and select an assigned device. Use **Service portal** for a form or equipment request.

Agents land on **My tickets**. **My overdue**, **Group tickets**, **Unassigned** and **Unread** show active work. Use **All tickets** for the full list. A new message increments the ticket revision for read tracking. Opening your assigned ticket marks that revision read. The toolbar can reverse it.

- Use **New** to select a requester, narrow the asset list and add a screenshot. Configure category suggestions in `.env` with `TICKET_CATEGORIES=Hardware|Software|Network`.
- Select rows to assign work, copy links or export CSV. With no selection **Export** downloads the current page. **Edit in grid view** saves priority and category in one transaction. A stale row cancels the batch.
- Reply or add a private note above the conversation. Update the assignment, priority, status or category alongside it. **Tickets** on the conversation returns to your previous view.
- The sidebar links directly to Inbox, Knowledge base, Service portal, Assets, Licenses and People. **Ctrl+K** searches the pages, tickets, equipment and people you can access. Open tickets stay in the tab bar. Type a page number and press Enter to jump. Mobile sorting is above the rows.
- Administrators can page through inbound exceptions, failed deliveries and sync history independently in **Settings → [Delivery & sync](site/settings-en.png)**. Retry eligible messages or review unresolved requester lookups reported by an enterprise connector. Confirmation and revocation require a reason.

**Email** uses the relay below. With SMTP configured, new inbound tickets receive an acknowledgement. Reply to that email to keep the same ticket. Matching uses Message-ID, In-Reply-To and References. Staff-only notes never enter the notification queue. An authorized public reply can include an attachment. Failed outbound deliveries can be retried from Settings.

**Knowledge base** searches up to three published, non-internal articles. An employee can ask follow-up questions and turn up to ten recent questions into an editable ticket. The answers stay in the conversation. The employee reviews the draft before submitting. **Suggest reply** uses the subject, description and latest public message from the requester. Review the article versions and insert the result into a draft. Sending is a separate action. A new installation has no articles. Publish reviewed procedures in **Knowledge base → New article** before relying on suggestions.

The default answer is a local article excerpt. For generation, configure an approved OpenAI-compatible HTTPS base in `AI_BASE_URL` (for example `https://model.example.org/v1`), `AI_MODEL` and `AI_KEY`. The server posts to `/chat/completions`. This sends the question, relevant ticket text, follow-up context and article excerpts to that provider. Never enter secrets. Each user has `AI_DAILY_LIMIT` requests per UTC day (default 40). In **Settings → [Knowledge & AI](site/limits-en.png)** administrators can pause generation, override the daily default or set a monthly cap. Leave daily blank for the server default. Set monthly to zero to remove the monthly cap. Web and Teams share the same per-person UTC limits. Failed provider calls count toward usage. A timeout, outage or exhausted allowance falls back to the excerpt. Follow-ups can use two previous questions over 15 minutes. Retrieval prunes stored questions older than 24 hours.

**Teams** requires a separate single-tenant bot. Set `TEAMS_TENANT_ID`, `TEAMS_BOT_ID` and `TEAMS_BOT_SECRET`. Register the HTTPS endpoint `/hooks/teams` with the [Bot Connector](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication?view=azure-bot-service-4.0), enable Teams personal scope and link the employee through Microsoft sign-in. Only personal conversations from the configured tenant are accepted. Ask a question, send `ticket Dock display blinks`, `my tickets` or `reply #123 I tried another cable`. Repeated activities reuse the same ticket. Failed responses retry up to eight attempts. Administrators can retry exhausted deliveries from Settings.

**Inventory** keeps organizational profiles and equipment custody separate from sign-in rights. Open **People** to search by employee number or department and follow the assigned asset and seat counts. Filter equipment by service state or Legal Hold. In a device overview, administrators can set or release a hold with a reason. Release it before changing the device or any allocation involving it. A hold restricts application edits and transfers. It does not implement an immutable evidence archive. See the [source field map](docs/migration.md).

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
  Teams -->|Bot Connector| API
  API --> KB[Published articles] --> Model[Optional model]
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

The table shows the v0.2.0 local run after the full test suite. The machine was shared with other builds. These figures describe a single run and are not service-level targets.

The core suite passed 53 tests plus the browser workflows. The Microsoft sign-in test runs a local authorization server with signed tokens and a temporary OpenSSL certificate. The authenticated Linux loopback run started with 500 tickets and 500 assets. For the two paginated requests it used 10,000 records in each table and returned 25 at a time. It measured sequential HTTP requests through JSON decoding, with ten warm-ups and 100 measured requests per endpoint. The create path includes the transaction and audit record. These are shared development host timings without external mail or WAN latency.

| Endpoint | p50 | p95 |
| --- | ---: | ---: |
| GET /api/tickets | 72.95 ms | 124.87 ms |
| GET /api/assets | 18.10 ms | 59.68 ms |
| POST /api/tickets | 8.51 ms | 15.79 ms |
| GET /api/tickets/page?size=25 | 9.77 ms | 16.18 ms |
| GET /api/assets/page?size=25 | 11.13 ms | 17.94 ms |

[MIT license](LICENSE). The [migration guide](docs/migration.md) lists supported tables and exclusions. Relay Desk has its own schema and does not run Snipe-IT plugins.

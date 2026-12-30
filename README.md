# Helpdesk Helper

[繁體中文](README.zh-TW.md) · [Workspace guide](docs/workspaces.md) · [Interactive screen tour](https://teddashh.github.io/helpdesk-system/) · [Snipe-IT migration](docs/migration.md)

Helpdesk Helper is a self-hosted service desk in English and Traditional Chinese. Facilities can collect repair locations, HR can handle benefits questions, and customer support can track returns. IT can still open a ticket from an assigned laptop and find the conversation in its asset history.

## Try a request from start to finish

[Try the browser demo](https://teddashh.github.io/helpdesk-system/#demo) to ask a question, review the evidence, hand a draft to support and answer as an agent. The resettable example uses fictional data in your browser. No account or model key is required.

For the real app with disposable accounts, run `./scripts/demo.sh` from this checkout. Open [the local demo](http://127.0.0.1:3411) in a separate browser profile. Follow [the sample VPN case](docs/demo.md) from Kai’s laptop to Jo’s reply. The demo has its own database and generated credentials. Use `./scripts/setup.sh` for an empty installation.

## Knowledge, agents and human review

1. **Ask before opening a ticket.** From Service portal or Knowledge base, try `VPN setup`. Inspect the cited version and line. An unknown error code, a request for a human or insufficient evidence leads to a handoff. The assistant suggests an editable incident, service request or question category.
2. **Control what goes to support.** Select **Create ticket from questions**. Edit the message, choose equipment and decide whether to include the reason and source references. Submitting the same linked conversation again returns its existing ticket. Staff see the handoff with the case. A suggested reply stays in the editor until a person sends it.
3. **Let an external customer check a guide.** An administrator in an additional Customer support workspace must explicitly share each published, non-internal revision. Signed-in customers can check their new request against these guides before submitting. This path uses local retrieval only. Editing a guide removes customer access unless the administrator shares it again.
4. **Connect an approved agent.** Open **Agent tools** as a staff member. Start with a workspace-specific, seven-day knowledge key. Opt in to ticket reads or change proposals separately. A person reviews the exact creation, reply, assignment or update in the browser. Expired or stale proposals cannot be applied. See [MCP setup and scope](docs/mcp.md).

Local retrieval uses PostgreSQL full-text and Chinese character indexes, bilingual terms, sparse TF-IDF cosine ranking and reciprocal rank fusion. Evidence checks run separately from ranking. The optional model only runs in the primary workspace and is subject to quotas and source checks. It can still make mistakes. Review the cited passage. To activate approved settings from `.env`, run `docker compose up -d --wait app`. Leave the model settings empty to keep retrieval local.

## Service workspaces

On a fresh installation, configure the primary workspace from a template to run a single department. Use a separate workspace for restricted cases. An additional Customer support workspace can share selected service forms with verified customers.

1. As a system administrator, open **Switch workspace → New workspace**. Choose Facilities, HR, Customer support, IT, Procurement, Finance, Maintenance, Legal or Security. Each template publishes two editable forms. Choose Custom service to start empty.
2. Choose a ticket prefix, categories and optional inventory and knowledge modules. Add people from your primary directory as requesters, agents or administrators in this workspace. Share the member portal link, such as `/?desk=2#portal`. Queues and access are separate for each workspace.
3. For customers outside the organization, configure HTTPS, SMTP and a dedicated mailbox on a Customer support workspace. Set `PUBLIC_SUPPORT_DESKS=3` for workspace 3 and share `/?support=3`. Customers sign in by single-use email link to open requests, follow their own conversations and exchange files. External access is disabled by default.

See [workspace roles and verified mail routing](docs/workspaces.md). HR, Finance, Legal, Security and external customer notifications omit ticket subjects, messages and attachments.

![Creating an HR workspace with editable request forms](site/workspaces-en.png)

## Handle one outage across separate tickets

When several employees report the same outage, select their tickets and choose **Major incident**. Record the impact, cause and workaround privately. Open **Team** on a linked ticket, review the ticket numbers and opt in to send a separate public update to each active conversation. Resolving the incident leaves each ticket's status unchanged. An incident can link up to 100 active, non-imported tickets. Each ticket can belong to one active incident.

Open **Devices**, **Licenses** or **Requester history** beside a draft in a ticket or the inbox. Check custody, service status, holds and any imported management observations. Linking a device rechecks the ticket revision, device revision and current custody. Refresh on a conflict.

Administrators can copy direct URLs from **Settings → Delivery & sync** for the web or SharePoint Quick Links. Use `/?launch=new` for a request and `/?launch=tickets` for the queue. The other destinations are `services`, `equipment` and `knowledge`. Microsoft sign-in returns to the selected destination. Both entry points use the same database and permissions. The settings view shows the configured services, worker heartbeat when present and source mapping counts.

For a [single unassigned hardware pilot](docs/migration.md#single-hardware-pilot), preview one approved offline record and apply its digest. The database enforces the one-record limit.

**Upgrade note.** Back up the database first. The [Snipe-IT importer](docs/migration.md) now requires a reviewed preview fingerprint on apply. Changed source data, target drift and unresolved reconciliation differences block the import.

## Start v0.4.0 with Docker Compose

1. Install Git, OpenSSL, Docker and Docker Compose. Check out the release on Linux or macOS.

   ```sh
   git clone --branch v0.4.0 https://github.com/teddashh/helpdesk-system.git
   cd helpdesk-system
   ```

2. Run `./scripts/setup.sh`. It generates random credentials in a private `.env` on first use, builds the containers and waits for health checks. The first build needs internet access.
3. Open [Helpdesk Helper](http://127.0.0.1:3410) on the same host. Use `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`, then change the password in **My account**. Add accounts in **People**. The installer adds no sample records.

Check readiness with `curl -fsS http://127.0.0.1:3410/healthz`. To stop while keeping data, run `docker compose down`. Restart with `docker compose up -d --wait`. Removing the database volume deletes all application data.

## Work with tickets and inventory

| Area | Actions |
| --- | --- |
| Service portal | Publish forms with required fields and choices. Employees can submit a ticket, request equipment, withdraw a pending request, sign for issued devices, reopen a ticket and rate completed work. |
| Inbox | Review a queue alongside conversations, requester history and equipment. Filter and page on the server. Assign batches or change priorities together. Stale selections return HTTP 409 without partial changes. |
| Agent workspace | Keep up to 12 open tabs, see other editors, insert articles and run macros. Public and internal drafts stay separate in this browser tab. Attach up to ten nonempty files totaling 5 MiB per new ticket, reply or note. Link cases, split a reply or merge eligible local tickets for the same requester. |
| Automation | Configure office hours, time zone, weekdays, holidays, first response and resolution targets. Pause clocks on Pending if selected. Route matching cases to individual agents or the least busy team member. Escalate work approaching a deadline, overdue resolutions or unanswered tickets. |
| Assets | Check hardware, licenses, components, accessories and consumables in or out. Track license seat numbers, maintenance dates, files, warranties, expiry, stock thresholds and straight-line depreciation. Consumable issues are permanent. |
| Inventory administration | Manage manufacturers, suppliers, models and custom fields. Run batch audits and location or category changes. Print QR labels and export filtered CSV. Review equipment requests separately from the applicant. |
| Knowledge and reporting | Publish, restore and archive articles. Collect helpfulness votes. Inspect SLA results, workload, satisfaction and manually classified equipment failures. Export workload CSV. |
| Administration | Set roles, service permissions, organization paths and employee assignments. Inspect connector runs, conflicts and failed email. Retry notifications and pause, resume or trigger configured integrations. |

**IT workflow.** In People, add a requester. Create hardware in Assets and publish it under Service portal → Equipment. In a separate browser session, request it as the employee. Approve it as staff, then sign the receipt as the employee. Open a ticket against the device and reply from Inbox. Use **?** for shortcuts.

Staff can see the full queue in each workspace where they have a staff role. Internal notes and their files are restricted to staff. A public reply can reopen a case. Deadlines default to continuous time until you set a calendar. When upgrading, unresolved cases without an earlier public staff response receive a first-response window starting at upgrade. Existing resolution deadlines are preserved.

**Historical imports.** Reports count imported tickets only when their original creation time is known. Resolution duration also requires a known source resolution time. Imported tickets are excluded from first-response and resolution SLA assessments, the 30-minute warning queue and timed escalations. For an imported case without a supplied response deadline, the desk calculates local deadlines from import time.

## From a question to a resolution

Employees start at **My tickets → New ticket**. Enter the problem, check **Ask knowledge base**, attach files and select an assigned device. Use **Service portal** for a form or equipment request.

Agents land on **My tickets**. **My overdue**, **Group tickets**, **Unassigned** and **Unread** show active work. Use **All tickets** for the full list. A new message increments the ticket revision for read tracking. Opening your assigned ticket marks that revision read. The toolbar can reverse it.

- Use **New** to select a requester, narrow the asset list and add a screenshot. Configure category suggestions in `.env` with `TICKET_CATEGORIES=Hardware|Software|Network`.
- Select rows to assign work, copy links or export CSV. With no selection **Export** downloads the current page. **Edit in grid view** saves priority and category in one transaction. A stale row cancels the batch.
- Reply or add a private note above the conversation. Update the assignment, priority, status or category alongside it. **Tickets** on the conversation returns to your previous view.
- The sidebar links directly to Inbox, Knowledge base, Service portal, Assets, Licenses and People. **Ctrl+K** searches the pages, tickets, equipment and people you can access. Open tickets stay in the tab bar. Type a page number and press Enter to jump. Mobile sorting is above the rows.
- Administrators can page through inbound exceptions, failed deliveries and sync history independently in **Settings → [Delivery & sync](site/settings-en.png)**. Retry eligible messages or review unresolved requester lookups reported by an enterprise connector. Confirmation and revocation require a reason.

### Find and hand off work

- Search for a phrase from a reply or a filename in the queue, Inbox or **Ctrl+K**. Staff searches also include private notes and their filenames. Open a message match to jump to the conversation entry. Under **Filters → Saved views**, name a search with its sort order, priority, category and inclusive UTC creation dates. Views are private to your account and the current queue.
- **Group tickets** shows unclaimed work. Claiming a ticket keeps its team. Choose **Filters → My teams · all active** to include claimed tickets. **My overdue** includes tickets that became late earlier today and skips paused work.
- In **Team**, follow a ticket or hand it to an agent with a private note. The new owner follows it automatically. **Team updates** shows changed active tickets you follow. Choose **Mark reviewed** after checking the conversation.
- Under **Automation → Routing and macros**, match text in the subject, category or description, optionally requiring an exact category. The first matching creation rule wins, lowest order first. Preview a sample before opening a case. Under **SLA calendar**, override first-reply minutes by priority. Leave an override blank to inherit the calendar default. The **SLA due within 30 min** queue and rule trigger cover first reply and resolution.

### Email, knowledge and Teams

**Email** uses the relay below. With SMTP configured, new inbound tickets receive an acknowledgement. Reply to that email to keep the same ticket. Matching uses Message-ID, In-Reply-To and References. Staff-only notes never enter the notification queue. Open **Email delivery history** on the ticket to check each recipient. An SMTP acceptance records handoff to the mail server. A later verified bounce is recorded separately. Administrators can retry eligible failures in **Settings → Delivery & sync**.

**Knowledge base** retrieves passages from up to three published, non-internal articles. Web citations show the article version and line number. The link carries start and end offsets to highlight the cited passage. If the article has changed, the desk shows the latest text with a warning. An employee can ask follow-up questions and turn up to ten recent questions into an editable ticket. The answers stay in the conversation. The employee reviews the draft before submitting. **Suggest reply** uses the subject, description and latest public message from the requester. Review the article versions and insert the result into a draft. Sending is a separate action. A new installation has no articles. Publish reviewed procedures in **Knowledge base → New article** before relying on suggestions.

The default answer is a local article excerpt. For generation, configure an approved OpenAI-compatible HTTPS base in `AI_BASE_URL` (for example `https://model.example.org/v1`), `AI_MODEL` and `AI_KEY`. The server posts to `/chat/completions`. This sends the question, relevant ticket text, follow-up context and article excerpts to that provider. Never enter secrets. Each user has `AI_DAILY_LIMIT` requests per UTC day (default 40). In **Settings → [Knowledge & AI](site/limits-en.png)** administrators can pause generation, override the daily default or set a monthly cap. Leave daily blank for the server default. Set monthly to zero to remove the monthly cap. Web and Teams share the same per-person UTC limits. Failed provider calls count toward usage. A timeout, outage or exhausted allowance falls back to the excerpt. Follow-ups can use two previous questions over 15 minutes. Retrieval prunes stored questions older than 24 hours.

**Teams** requires a separate single-tenant bot. Set `TEAMS_TENANT_ID`, `TEAMS_BOT_ID` and `TEAMS_BOT_SECRET`. Register the HTTPS endpoint `/hooks/teams` with the [Bot Connector](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication?view=azure-bot-service-4.0), enable Teams personal scope and link the employee through Microsoft sign-in. Only personal conversations from the configured tenant are accepted. Ask a knowledge question to receive an answer and a confirmation card. Within 30 minutes you can edit the subject, select an assigned device and submit the original question to IT. Opt in on the card to receive previews of public staff replies in that chat. Send `stop #123` to unsubscribe. The direct command `ticket Dock display blinks` creates a ticket immediately. Use `my tickets` or `reply #123 I tried another cable` to follow up. Repeated activities reuse the same ticket. Failed responses retry up to eight attempts. Administrators can retry exhausted deliveries from Settings.

### Inventory and renewal reminders

**Inventory** keeps organizational profiles and equipment custody separate from sign-in rights. Open **People** to search by employee number or department and follow the assigned asset and seat counts. Filter equipment by service state or Legal Hold. In a device overview, administrators can set or release a hold with a reason. Release it before changing the device or any allocation involving it. A hold restricts application edits and transfers. It does not implement an immutable evidence archive. See the [source field map](docs/migration.md).

- Under **Inventory report → License renewal tickets**, an administrator can choose **Enable and assign to me**. Hourly checks open one ticket per license and deadline within 30 days of the earlier expiry or termination date. Active tickets escalate with seven days remaining. Checks skip held, pending and retired items. Use **Check now** for an immediate pass. New checkouts stop on the deadline.
- When a connector supplies Intune observations, open **Inventory report → Device discrepancies** (`#assets?view=reconcile`). Assign a reviewer, record the reason and link an existing ticket or open one without copying device details or review notes into it. The review tracks the discrepancy locally. A subsequent connector check verifies clearance. The review writes nothing to Intune.

## Microsoft Entra sign-in

1. Register a single-tenant **Web** application with the exact redirect URI `https://desk.example.org/auth/entra/callback`, replacing the origin with your own. Add the [optional ID token claim](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference) `acct`. Leave implicit flows off. The app requests `openid profile email`.
2. Upload the public RSA certificate to Entra. Put the matching PEM files `client.crt` and `client.key` in a dedicated directory outside the repository. Restrict access to the app container user (UID 1000). Set `ENTRA_CERT_DIR` to the absolute directory path, `PUBLIC_URL` to the HTTPS origin, and `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID` to the directory and application IDs in `.env`. Run `docker compose up -d --build --wait app`. Check `/auth/options` for `{"entra":true}`. Rotate the certificate before expiration and recreate the app.
3. Sign in with a member account. New members start as requesters. A local administrator can verify the account in **People** and change the role. Keep an active local administrator for recovery.

Helpdesk Helper checks the tenant and object ID. A matching email alone never grants access to existing records. For an imported active requester without a password, use **People → Link Microsoft SSO** after independently verifying the employee's Entra user object ID. Re-enter the requester email and check the SSO badge. Password changes for linked accounts take place in Microsoft. Signing out ends the local session. Deactivate an account in **People** to revoke desk sessions immediately.

## Email intake

Use the following endpoints for the primary mailbox. Other workspaces use [verified per-workspace endpoints](docs/workspaces.md) and require `X-Verified-Recipient`.

Configure a trusted relay that verifies the sender and replaces any client-supplied verification header. Set `INBOUND_ADDRESS` and a random `INBOUND_TOKEN` of at least 32 characters in the app environment. Leave both empty to disable intake. Send raw MIME over HTTPS with a unique Message-ID. The verified sender must match an active account and the From address. The receiver uses message references to thread replies and deduplicates retries. Limit each request to 10 MiB, up to ten files of 5 MiB each. Use a single intake path per mailbox.

```sh
curl --fail-with-body "$PUBLIC_URL/hooks/mail" \
  -H "Authorization: Bearer $INBOUND_TOKEN" \
  -H "X-Verified-Sender: $VERIFIED_SENDER" \
  -H 'Content-Type: message/rfc822' --data-binary @message.eml
```

The relay may set `X-Verified-Received-At` to the ISO 8601 receipt time with a timezone. Helpdesk Helper otherwise uses the server clock and ignores the sender's Date header. Strip client-supplied verification headers before setting trusted values.

For a verified permanent failure, the same relay can POST JSON to `/hooks/mail/bounce` with the same bearer token. Supply the original outbound Message-ID including angle brackets, the accepted recipient and a permanent SMTP status. Replace the example values with the verified receipt. An unrecognized message and recipient pair returns HTTP 404. Repeating a report preserves the first recorded bounce.

```json
{"messageId":"<123e4567-e89b-42d3-a456-426614174000@relay.invalid>","recipient":"employee@example.org","status":"5.1.1"}
```

## Components and data

```mermaid
flowchart LR
  UI[React portal] -->|HTTP session| API[Fastify]
  Entra[Microsoft Entra] <-->|Optional OIDC| API
  API <-->|Tickets, accounts, stock, attachments| DB[(PostgreSQL)]
  Relay[Verified MIME relay] --> API
  Teams -->|Bot Connector| API
  MCP[Agent · stdio] -->|Scoped tools| API
  API --> Review[Human approval] --> DB
  API --> KB[Hybrid retrieval] --> Gate[Evidence check] --> Model[Optional model]
  API <--> Redis
  API -->|Server-sent events| UI
  DB --> Outbox[Mail worker]
  Outbox -->|Optional| SMTP
  Snapshot[Read-only MySQL snapshot] --> Import[Import CLI] --> DB
```

PostgreSQL holds the authoritative records. Redis broadcasts refresh signals. The app rechecks the session on API requests. The primary directory manages member accounts. Each additional workspace stores its cases and local roles in a separate schema. Each installation needs its own database and Redis instance.

## Configuration and operations

Copy settings from [the example](.env.example) when provisioning manually. Use a URL-safe random database password. Compose generates the internal database and Redis URLs. Bootstrap credentials only initialize the first administrator. Editing them later does not rotate a stored password.

| Variable | Use |
| --- | --- |
| `APP_PORT` | Loopback port, default 3410. |
| `PUBLIC_URL` | Set the exact HTTPS origin without a trailing slash behind a reverse proxy. Preserve the Host header and disable buffering for `/api/events`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD` | Optional outbound mail. For example, use `smtp.example.org`, port 587 and `desk@example.org`. Remote servers require TLS. Eight failed attempts leave the job visible in Settings. |
| `SNIPE_MYSQL_URL`, `SNIPE_PREFIX`, `SNIPE_CUSTOM_FIELDS` | Supply only to the import process. [Preview the import](docs/migration.md) on a restored snapshot first. |

A signed-in browser can call the API on the same origin. This creates a real request in the primary workspace. Use `/d/2/api/tickets` to target workspace 2.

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
npm run browser:coordination
npm run browser:desks
npm run browser:mcp
npm run test:site
npm run benchmark
```

### v0.4.0 measurements

All 89 tests in `npm run check` passed locally. The Chromium flows above also cover customer intake, staff review of MCP proposals, and handing off an edited request with citations. The Pages test exercises both languages and the offline tour.

On Node.js 24.22.1 and PostgreSQL 17.11, `npm run benchmark` measured 100 requests per route after ten warm-ups. With 10,000 records of each kind, fetching the first 25 tickets took 6.02 ms at p50 and 6.34 ms at p95. The equivalent asset page took 7.18 ms and 7.94 ms.

A separate retrieval comparison used 20 bilingual articles averaging 23,793 characters and five questions per batch. We alternated the two implementations for two warm-ups and ten measured pairs. Skipping passages that could not improve the match reduced the median batch time from 785.15 ms to 482.79 ms. All 60 paired responses, including citation offsets, matched byte for byte. These local figures exclude model and external network latency.

[MIT license](LICENSE). The [migration guide](docs/migration.md) lists supported tables and exclusions. Helpdesk Helper has its own schema and does not run Snipe-IT plugins.

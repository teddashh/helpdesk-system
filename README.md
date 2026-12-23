# Relay Desk

[繁體中文](README.zh-TW.md) · [Interactive screen tour](https://teddashh.github.io/helpdesk-system/) · [Snipe-IT migration](docs/migration.md)

Relay Desk is a self-hosted helpdesk and IT inventory for one organization. Open a ticket from an assigned laptop, reply to its owner and find the conversation again in the asset history. The application and documentation support English and Traditional Chinese.

![The ticket queue links each request to its asset](site/queue-en.png)

## Start with Docker Compose

1. Install Git, OpenSSL, Docker and Docker Compose. Check out the release on Linux or macOS.

   ```sh
   git clone --branch v0.1.0 https://github.com/teddashh/helpdesk-system.git
   cd helpdesk-system
   ```

2. Run `./scripts/setup.sh`. It generates random credentials in a private `.env` on first use, builds the containers and waits for health checks. The first build needs internet access.
3. Open [Relay Desk](http://127.0.0.1:3410) on the same host. Use `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`, then change the password in **My account**. Add accounts in **People**. The installer adds no sample records.

Check readiness with `curl -fsS http://127.0.0.1:3410/healthz`. To stop while keeping data, run `docker compose down`. Restart with `docker compose up -d --wait`. Removing the database volume deletes all application data.

## Work with tickets and inventory

| Area | Actions |
| --- | --- |
| Requesters | Submit and reopen requests, see assigned assets, reply with a file up to 5 MiB and read published articles. |
| Agents | Filter queues by owner, priority or deadline. Assign work, insert an article, add an internal note, review changes and link an asset. |
| Inventory | Track hardware, licenses, accessories, consumables and components. Check items out and in, record audits, print QR labels and export filtered CSV. Consumable issues are final. |
| Administration | Manage roles and active accounts, set elapsed-hour resolution targets by priority and inspect integration state. Stale edits return HTTP 409. |

Use **?** for shortcuts. When editing a request, choose **Internal note** before adding staff-only information. A public reply reopens a resolved or closed ticket. Deadlines use elapsed hours, including weekends. Search and pagination run in the browser over the records the user can access. Test the expected inventory size before rollout.

## Components and data

```mermaid
flowchart LR
  UI[React portal] -->|HTTP session| API[Fastify]
  API <-->|Tickets, accounts, stock, attachments| DB[(PostgreSQL)]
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
npm run check && npm run browser && npm run test:site
npm run benchmark
```

The Linux loopback benchmark used an authenticated session, 500 tickets and 500 assets. It measured sequential HTTP requests through JSON decoding, with ten warm-ups and 100 measured requests per endpoint. The create path includes the transaction and audit record. No external mail or WAN latency was included.

| Endpoint | p50 | p95 |
| --- | ---: | ---: |
| GET /api/tickets | 9.89 ms | 12.20 ms |
| GET /api/assets | 10.77 ms | 15.75 ms |
| POST /api/tickets | 33.31 ms | 41.67 ms |

[MIT license](LICENSE). The [migration guide](docs/migration.md) lists supported tables and exclusions. Relay Desk has its own schema and does not run Snipe-IT plugins.

CREATE TABLE IF NOT EXISTS users (
 id serial PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL, role text NOT NULL CHECK (role IN ('admin','agent','requester')),
 password text, active boolean NOT NULL DEFAULT true, created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS assets (
 id serial PRIMARY KEY, tag text UNIQUE NOT NULL, name text NOT NULL, serial text, model text, category text, location text,
 status text NOT NULL DEFAULT 'Ready', assigned_to int REFERENCES users, kind text NOT NULL DEFAULT 'Hardware', details jsonb NOT NULL DEFAULT '{}',
 version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tickets (
 id serial PRIMARY KEY, subject text NOT NULL, body text NOT NULL DEFAULT '', requester_id int NOT NULL REFERENCES users,
 assignee_id int REFERENCES users, asset_id int REFERENCES assets, priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High','Urgent')),
 status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Pending','Resolved','Closed')),
 category text NOT NULL DEFAULT 'General', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 due_at timestamptz NOT NULL DEFAULT now()+interval '24h', resolved_at timestamptz, version int NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS history (
 id serial PRIMARY KEY, entity text NOT NULL, entity_id int NOT NULL, actor int REFERENCES users,
 action text NOT NULL, data jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS integrations (
 name text PRIMARY KEY, state text NOT NULL, message text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_owner ON tickets(requester_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS ticket_assets ON tickets(asset_id);
CREATE INDEX IF NOT EXISTS history_entity ON history(entity,entity_id,id);
CREATE TABLE IF NOT EXISTS sessions(token text PRIMARY KEY,user_id int REFERENCES users NOT NULL,expires timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS sla(priority text PRIMARY KEY,hours int NOT NULL CHECK(hours BETWEEN 1 AND 8760));
INSERT INTO sla VALUES ('Low',72),('Normal',24),('High',8),('Urgent',2) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS messages(
 id serial PRIMARY KEY,ticket_id int REFERENCES tickets NOT NULL,author_id int REFERENCES users NOT NULL,
 body text NOT NULL,internal boolean NOT NULL,filename text,attachment bytea,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_ticket ON messages(ticket_id,id);
CREATE TABLE IF NOT EXISTS articles(
 id serial PRIMARY KEY,title text NOT NULL,body text NOT NULL,internal boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mail_queue(
 id serial PRIMARY KEY,recipient int REFERENCES users NOT NULL,ticket_id int REFERENCES tickets NOT NULL,reason text NOT NULL,
 attempts int NOT NULL DEFAULT 0,next_try timestamptz NOT NULL DEFAULT now(),sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS mail_pending ON mail_queue(next_try) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS ticket_origins (
 ticket_id int PRIMARY KEY REFERENCES tickets, source text NOT NULL, url text
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS ticket_updated ON tickets(updated_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS ticket_active_due ON tickets(due_at,id) WHERE status IN ('Open','Pending');
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS merged_into integer REFERENCES tickets;
CREATE INDEX IF NOT EXISTS merged_parent ON tickets(merged_into) WHERE merged_into IS NOT NULL;
CREATE TABLE IF NOT EXISTS ticket_links(a integer REFERENCES tickets,b integer REFERENCES tickets,kind text NOT NULL,PRIMARY KEY(a,b),CHECK(a<b));
CREATE INDEX IF NOT EXISTS linked_b ON ticket_links(b);
CREATE TABLE IF NOT EXISTS viewers(ticket integer REFERENCES tickets,viewer integer REFERENCES users,seen timestamptz DEFAULT now(),editing boolean NOT NULL,PRIMARY KEY(ticket,viewer));
CREATE TABLE IF NOT EXISTS integration_controls(name text PRIMARY KEY,paused boolean NOT NULL DEFAULT false,requested_at timestamptz,processed_at timestamptz);
CREATE TABLE IF NOT EXISTS integration_runs(id serial PRIMARY KEY,name text NOT NULL,mode text NOT NULL,state text NOT NULL,summary jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS mail_ids(message_id text PRIMARY KEY,ticket_id int NOT NULL REFERENCES tickets,sender int REFERENCES users);
ALTER TABLE mail_queue ADD COLUMN IF NOT EXISTS delivery_id uuid DEFAULT gen_random_uuid();

-- Directory synchronization may link an existing account without granting login.
CREATE TABLE IF NOT EXISTS directory_links (
 tenant text NOT NULL,external_id text NOT NULL,user_id int NOT NULL UNIQUE REFERENCES users,
 managed boolean NOT NULL, PRIMARY KEY(tenant,external_id)
);
ALTER TABLE directory_links ADD COLUMN IF NOT EXISTS sso boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS entra_flows (
 state_hash text PRIMARY KEY,browser_hash text NOT NULL,nonce text NOT NULL,verifier text NOT NULL,
 expires timestamptz NOT NULL DEFAULT now()+interval '10 minutes'
);
ALTER TABLE entra_flows ADD COLUMN IF NOT EXISTS destination text;
CREATE INDEX IF NOT EXISTS entra_expiry ON entra_flows(expires);
CREATE TABLE IF NOT EXISTS mailbox_state(scope text PRIMARY KEY,cursor text NOT NULL);
CREATE TABLE IF NOT EXISTS mailbox_jobs(id serial PRIMARY KEY,scope text NOT NULL,remote_id text NOT NULL,sender text,received_at timestamptz NOT NULL,state text NOT NULL,reason text,ticket_id int REFERENCES tickets,attempts int DEFAULT 0 NOT NULL,next_try timestamptz DEFAULT now() NOT NULL,UNIQUE(scope,remote_id));
CREATE INDEX IF NOT EXISTS mailbox_due ON mailbox_jobs(scope,next_try) WHERE state='waiting';
ALTER TABLE mail_queue ADD COLUMN IF NOT EXISTS reply_id integer REFERENCES messages ON DELETE SET NULL;
ALTER TABLE mail_ids ADD COLUMN IF NOT EXISTS received_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS mail_threads ON mail_ids(ticket_id,sender,received_at DESC);
CREATE TABLE IF NOT EXISTS support_identity_reviews(
 id serial PRIMARY KEY,scope text NOT NULL,item_id text NOT NULL,field text NOT NULL,lookup_id text NOT NULL,
 user_id int REFERENCES users, email text,reason text,version int NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(scope,item_id),CHECK ((email IS NULL)=(user_id IS NULL))
);
CREATE INDEX IF NOT EXISTS mailbox_exceptions ON mailbox_jobs(received_at DESC,id DESC) WHERE state IN ('failed','rejected') OR (state='waiting' AND attempts>0);
CREATE INDEX IF NOT EXISTS failed_notifications ON mail_queue(id DESC) WHERE sent_at IS NULL AND attempts>=8;

-- Keep the first file on messages so existing ticket links and earlier imports still work.
CREATE TABLE IF NOT EXISTS message_files(
 message_id int REFERENCES messages ON DELETE CASCADE,
 position smallint CHECK(position BETWEEN 2 AND 10),
 filename text NOT NULL, attachment bytea NOT NULL CHECK(octet_length(attachment)<=5242880),
 PRIMARY KEY(message_id,position)
);
ALTER TABLE mail_queue
 ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
 ADD COLUMN IF NOT EXISTS cancelled_reason text,
 ADD COLUMN IF NOT EXISTS accepted_recipient text,
 ADD COLUMN IF NOT EXISTS bounced_at timestamptz,
 ADD COLUMN IF NOT EXISTS bounce_status text,
 ADD COLUMN IF NOT EXISTS retry_of int REFERENCES mail_queue;
CREATE UNIQUE INDEX IF NOT EXISTS mail_retry_once ON mail_queue(retry_of) WHERE retry_of IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mail_delivery_id ON mail_queue(delivery_id);
CREATE INDEX IF NOT EXISTS ticket_delivery_history ON mail_queue(ticket_id,id DESC);
CREATE INDEX IF NOT EXISTS mail_bounces ON mail_queue(id DESC) WHERE bounced_at IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS external_customer boolean NOT NULL DEFAULT false;
ALTER TABLE entra_flows ADD COLUMN IF NOT EXISTS desk_id integer;
-- Customer identities are local to a single support workspace.
CREATE SEQUENCE IF NOT EXISTS customer_ids START WITH 1000000000 MAXVALUE 2147483647;
CREATE TABLE IF NOT EXISTS customer_links(
 email text PRIMARY KEY, digest text UNIQUE NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT now(), redeemed_at timestamptz
);
CREATE INDEX IF NOT EXISTS customer_links_age ON customer_links(issued_at);
CREATE TABLE IF NOT EXISTS customer_sessions(
 digest text PRIMARY KEY,user_id integer REFERENCES users NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '8 hours'
);
CREATE INDEX IF NOT EXISTS customer_session_expiry ON customer_sessions(expires_at);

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

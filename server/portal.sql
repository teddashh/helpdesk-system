CREATE TABLE IF NOT EXISTS portal_grants (
 user_id int PRIMARY KEY REFERENCES users,
 version int NOT NULL DEFAULT 1,
 grants jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_catalog (
 id serial PRIMARY KEY, name text UNIQUE NOT NULL, description text NOT NULL,
 fields jsonb NOT NULL, published boolean NOT NULL, version int NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS portal_equipment (
 asset_id int PRIMARY KEY REFERENCES assets, published boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS equipment_requests (
 id serial PRIMARY KEY, requester_id int NOT NULL REFERENCES users, asset_id int NOT NULL REFERENCES assets,
 note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','cancelled','approved','rejected')),
 decided_by int REFERENCES users, decided_at timestamptz, response text, allocation_id int UNIQUE
);
CREATE UNIQUE INDEX IF NOT EXISTS open_equipment_request ON equipment_requests(requester_id,asset_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS requested_items ON equipment_requests(requester_id,id DESC);
CREATE TABLE IF NOT EXISTS portal_receipts (
 allocation_id int PRIMARY KEY, asset_id int NOT NULL REFERENCES assets,
 user_id int NOT NULL REFERENCES users, quantity int NOT NULL,
 signature text NOT NULL, signed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organization_nodes (
 id serial PRIMARY KEY, name text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Company','Department','Location')),
 parent_id int REFERENCES organization_nodes,
 version int NOT NULL DEFAULT 1,
 CHECK ((kind='Company')=(parent_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_sibling ON organization_nodes(coalesce(parent_id,0),lower(name));
CREATE OR REPLACE VIEW organization_tree AS
 WITH RECURSIVE tree(id,name,kind,parent_id,version,path,ancestry) AS (
   SELECT id,name,kind,parent_id,version,name,ARRAY[id] FROM organization_nodes WHERE parent_id IS NULL
   UNION ALL
   SELECT c.id,c.name,c.kind,c.parent_id,c.version,p.path || ' / ' || c.name,p.ancestry||c.id
   FROM organization_nodes c JOIN tree p ON p.id=c.parent_id
 ) SELECT * FROM tree;
CREATE TABLE IF NOT EXISTS organization_members (
 user_id int PRIMARY KEY REFERENCES users,
 department_id int REFERENCES organization_nodes,
 location_id int REFERENCES organization_nodes,
 version int NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS ticket_ratings (
 ticket_id int PRIMARY KEY REFERENCES tickets, score int NOT NULL CHECK (score BETWEEN 1 AND 5),
 comment text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rating_date ON ticket_ratings(created_at DESC);

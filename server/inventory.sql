ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 0),
    ADD COLUMN IF NOT EXISTS unavailable integer NOT NULL DEFAULT 0 CHECK (unavailable >= 0 AND unavailable <= quantity),
    ADD COLUMN IF NOT EXISTS last_audit timestamptz,
    ADD COLUMN IF NOT EXISTS next_audit date;
CREATE TABLE IF NOT EXISTS allocations (
    id serial PRIMARY KEY,
    asset_id integer NOT NULL REFERENCES assets,
    user_id integer REFERENCES users,
    target_asset_id integer REFERENCES assets,
    target_location text,
    quantity integer NOT NULL CHECK (quantity > 0),
    checked_out timestamptz NOT NULL DEFAULT now(),
    due_at date,
    CHECK (asset_id <> target_asset_id),
    CHECK (num_nonnulls(user_id,target_asset_id,target_location) >= 1)
);
CREATE INDEX IF NOT EXISTS allocations_item ON allocations(asset_id);
CREATE INDEX IF NOT EXISTS allocations_user ON allocations(user_id);
CREATE INDEX IF NOT EXISTS allocations_target ON allocations(target_asset_id);
CREATE INDEX IF NOT EXISTS assets_hardware ON assets(assigned_to);
CREATE INDEX IF NOT EXISTS asset_events ON history(entity_id,id DESC) WHERE entity = 'asset';
CREATE TABLE IF NOT EXISTS snipe_map (
    source_table text NOT NULL, source_id bigint NOT NULL,
    target_id integer NOT NULL, PRIMARY KEY(source_table,source_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS snipe_person ON snipe_map(target_id) WHERE source_table='users';
CREATE INDEX IF NOT EXISTS asset_order ON assets(updated_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS work_edits (
 history_id int PRIMARY KEY REFERENCES history ON DELETE CASCADE,
 data jsonb NOT NULL
);
CREATE OR REPLACE VIEW work_orders AS
 SELECT h.entity_id as asset_id,h.id,h.created_at,h.data||coalesce(e.data,'{}'::jsonb) as data
 FROM history h LEFT JOIN work_edits e ON h.id=e.history_id
 WHERE h.entity='asset' AND h.action='Maintenance';
CREATE TABLE IF NOT EXISTS asset_files (
 id serial PRIMARY KEY,
 asset int NOT NULL REFERENCES assets,
 name text NOT NULL,
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 5242880),
 actor int NOT NULL REFERENCES users,
 uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS asset_files_asset ON asset_files(asset,id DESC);
CREATE TABLE IF NOT EXISTS stock_catalog(
 id serial PRIMARY KEY,
 name text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Model','Manufacturer','Supplier')),
 maker text NOT NULL,
 email text NOT NULL,
 notes text NOT NULL,
 fields jsonb NOT NULL DEFAULT '[]'::jsonb,
 archived boolean NOT NULL DEFAULT false,
 version int NOT NULL DEFAULT 1,
 UNIQUE(kind,name)
);

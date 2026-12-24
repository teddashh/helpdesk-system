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
CREATE OR REPLACE FUNCTION stock_date(raw text) RETURNS date
 LANGUAGE sql STABLE STRICT AS $$
 SELECT CASE WHEN left(raw,10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   AND pg_input_is_valid(left(raw,10),'date') THEN left(raw,10)::date END
$$;
CREATE OR REPLACE FUNCTION stock_amount(raw text) RETURNS numeric
 LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT CASE WHEN raw ~ '^[0-9]{1,16}([.][0-9]{1,6})?$' THEN raw::numeric END
$$;
CREATE OR REPLACE FUNCTION license_deadline(d jsonb) RETURNS date
 LANGUAGE sql STABLE STRICT AS $$
 SELECT least(stock_date(d->>'expiration_date'),stock_date(d->>'termination_date'))
$$;
CREATE OR REPLACE VIEW stock_lifecycle AS
WITH base AS (
 SELECT a.id,a.tag,a.kind,a.name,a.status,a.next_audit,a.category,a.location,
  a.quantity,case when a.kind='License' and license_deadline(a.details)<=current_date then 0
 else a.quantity-a.unavailable-coalesce(issued.qty,0) end as available,
  stock_date(a.details->>'purchase_date') as purchased,
  stock_amount(a.details->>'purchase_cost') as cost,
  stock_amount(a.details->>'depreciation_months') as life,
  coalesce(stock_amount(a.details->>'residual_value'),0) as residual,
  stock_amount(a.details->>'min_amt') as threshold,
  stock_amount(a.details->>'warranty_months') as warranty_months,
  coalesce(stock_date(a.details->>'asset_eol_date'),stock_date(a.details->>'eol_date')) as eol,
  case when a.kind='License' then license_deadline(a.details) else stock_date(a.details->>'expiration_date') end as expiry,
  coalesce(service.cost,0) as maintenance,service.due as service_due,issued.due as return_due
 FROM assets a
 LEFT JOIN (SELECT asset_id,sum(quantity) qty,min(due_at) due FROM allocations GROUP BY asset_id) issued ON issued.asset_id=a.id
 LEFT JOIN (SELECT asset_id,sum(stock_amount(data->>'cost')) cost,min(stock_date(data->>'expected_completion_date')) FILTER (WHERE stock_date(data->>'completed_at') IS NULL) due FROM work_orders
 WHERE coalesce(data->>'archived','false')<>'true' GROUP BY asset_id) service ON service.asset_id=a.id
), age_months AS (
 SELECT *,extract(year from age(current_date,purchased))*12+extract(month from age(current_date,purchased)) as months FROM base
)
SELECT *,CASE WHEN warranty_months BETWEEN 1 AND 1200 THEN (purchased + make_interval(months=>warranty_months::int))::date END as warranty,
 CASE WHEN life>0 AND purchased IS NOT NULL AND residual<=cost
 THEN round(cost-(cost-residual)*greatest(0,least(months,life))/life,2)
 ELSE cost END AS value FROM age_months;
CREATE TABLE IF NOT EXISTS license_positions(
 asset_id int NOT NULL REFERENCES assets,
 seat int NOT NULL CHECK (seat>0),
 allocation_id int REFERENCES allocations,
 PRIMARY KEY(asset_id,seat)
);
CREATE INDEX IF NOT EXISTS license_assigned ON license_positions(allocation_id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS inventory_person boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS inventory_profile jsonb NOT NULL DEFAULT '{}';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS legal_hold boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS service_state text NOT NULL DEFAULT 'Unclassified'
 CHECK(service_state IN ('Unclassified','In service','Spare','Out of service','Archived'));

CREATE OR REPLACE FUNCTION initialize_inventory_state() RETURNS void LANGUAGE sql AS $$
 WITH initial AS (
   INSERT INTO snipe_map(source_table,source_id,target_id)
   SELECT 'initial_state',source_id,target_id FROM snipe_map WHERE source_table='assets'
   ON CONFLICT DO NOTHING RETURNING target_id
 )
 UPDATE assets SET legal_hold=coalesce(lower(trim(details->>'source_status'))='legal hold',false),
 service_state=CASE WHEN status='Retired' THEN 'Archived'
 WHEN lower(details->>'source_status')='in use' THEN 'In service'
 WHEN lower(details->>'source_status') in ('spare','ready to deploy') THEN 'Spare'
 WHEN status='Repair' THEN 'Out of service' ELSE 'Unclassified' END
 WHERE id IN (SELECT target_id FROM initial);
$$;
SELECT initialize_inventory_state();

CREATE OR REPLACE FUNCTION custody_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item record;
BEGIN
 FOR item IN SELECT legal_hold,service_state FROM assets
 WHERE id IN (OLD.asset_id,OLD.target_asset_id,NEW.asset_id,NEW.target_asset_id)
 ORDER BY id FOR SHARE LOOP
   IF item.legal_hold OR (TG_OP='INSERT' AND item.service_state IN ('Out of service','Archived')) THEN
     RAISE EXCEPTION 'Custody restricted' USING ERRCODE='P4410';
   END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER custody_guard BEFORE INSERT OR UPDATE OR DELETE ON allocations
 FOR EACH ROW EXECUTE FUNCTION custody_guard();

CREATE TABLE IF NOT EXISTS held_observations (
 asset_id int PRIMARY KEY REFERENCES assets ON DELETE CASCADE,version int NOT NULL,
 presence text NOT NULL CHECK(presence IN ('Managed','Missing')), observed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS renewal_policy(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false, owner int REFERENCES users
);
INSERT INTO renewal_policy DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS license_renewals(
 asset_id int REFERENCES assets NOT NULL, deadline date NOT NULL,
 ticket_id int UNIQUE NOT NULL REFERENCES tickets,urgent boolean NOT NULL,
 PRIMARY KEY(asset_id,deadline)
);
 CREATE TABLE IF NOT EXISTS intune_conflicts(
 id serial PRIMARY KEY,tenant text NOT NULL,device_id text NOT NULL,kind text NOT NULL,detail text NOT NULL,
 first_seen timestamptz NOT NULL DEFAULT now(),last_seen timestamptz NOT NULL DEFAULT now(),resolved_at timestamptz,
 assignee_id int REFERENCES users,ticket_id int REFERENCES tickets,reason text,version int NOT NULL DEFAULT 1,
 UNIQUE(tenant,device_id,kind));
 CREATE INDEX IF NOT EXISTS intune_conflicts_open ON intune_conflicts(tenant,id) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS inventory_pilot (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 source_id bigint NOT NULL, target_id int REFERENCES assets NOT NULL,
 digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE inventory_pilot ADD COLUMN IF NOT EXISTS promoted_at timestamptz;

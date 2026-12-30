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

ALTER TABLE articles
 ADD COLUMN IF NOT EXISTS external boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'General',
 ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'published' CHECK(stage IN ('draft','published','archived')),
 ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS editor int REFERENCES users,
 ADD COLUMN IF NOT EXISTS updated_at timestamptz;
CREATE TABLE IF NOT EXISTS article_revisions (
 article_id int REFERENCES articles ON DELETE CASCADE, version int NOT NULL,
 title text NOT NULL, body text NOT NULL, internal boolean NOT NULL, category text NOT NULL,
 stage text NOT NULL, editor int REFERENCES users, created_at timestamptz NOT NULL,
 PRIMARY KEY (article_id,version)
);
CREATE TABLE IF NOT EXISTS article_votes (
 article_id int REFERENCES articles ON DELETE CASCADE, user_id int REFERENCES users,
 helpful boolean NOT NULL, PRIMARY KEY (article_id,user_id)
);

CREATE INDEX IF NOT EXISTS reporting_created ON tickets(created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS equipment_incidents (
 ticket_id int REFERENCES tickets, asset_id int REFERENCES assets,
 failure boolean, revision int NOT NULL DEFAULT 1,
 PRIMARY KEY(ticket_id,asset_id)
);

CREATE TABLE IF NOT EXISTS assistant_usage (
 user_id integer REFERENCES users NOT NULL, day date NOT NULL, calls integer NOT NULL,
 PRIMARY KEY(day,user_id)
);
CREATE TABLE IF NOT EXISTS assistant_turns (
 id bigserial PRIMARY KEY, user_id integer REFERENCES users NOT NULL, thread text NOT NULL,
 question text NOT NULL, articles int[] NOT NULL, mode text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE assistant_turns
 ADD COLUMN IF NOT EXISTS intent text, ADD COLUMN IF NOT EXISTS reason text,
 ADD COLUMN IF NOT EXISTS cited jsonb;
CREATE TABLE IF NOT EXISTS assistant_handoffs (
 user_id int NOT NULL REFERENCES users, thread uuid NOT NULL,
 ticket_id int UNIQUE NOT NULL REFERENCES tickets, PRIMARY KEY (user_id,thread)
);
CREATE INDEX IF NOT EXISTS assistant_context ON assistant_turns(user_id,thread,id DESC);
CREATE INDEX IF NOT EXISTS assistant_expiry ON assistant_turns(created_at);
CREATE INDEX IF NOT EXISTS article_search ON articles USING gin
(to_tsvector('simple',title||' '||category||' '||body)) WHERE stage='published' and not internal;

CREATE OR REPLACE FUNCTION article_han_chars(input text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 SELECT ARRAY(SELECT DISTINCT m[1] FROM regexp_matches(input COLLATE "C", '([一-鿿])', 'g') m)
$$;
CREATE INDEX IF NOT EXISTS article_han ON articles USING gin (article_han_chars(title||' '||body))
 WHERE stage='published' AND NOT internal;

CREATE TABLE IF NOT EXISTS teams_inbox (
 event text PRIMARY KEY, tenant text NOT NULL, bot text NOT NULL, actor int REFERENCES users NOT NULL,
 service text NOT NULL, conversation text NOT NULL, activity text NOT NULL,
 response text, attempts int NOT NULL DEFAULT 0, retry_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teams_due ON teams_inbox(retry_at) WHERE response IS NOT NULL;

CREATE TABLE IF NOT EXISTS assistant_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT true,
 daily integer CHECK(daily between 1 and 10000),monthly integer NOT NULL DEFAULT 0 CHECK(monthly between 0 and 310000),
 version integer NOT NULL DEFAULT 1
);
INSERT INTO assistant_policy DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE INDEX IF NOT EXISTS assistant_person_days ON assistant_usage(user_id,day);
CREATE OR REPLACE FUNCTION reserve_model_call(actor integer, default_daily integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
 policy assistant_policy%rowtype;
 today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
 -- Web and Teams can reach the last call for one user simultaneously.
 PERFORM pg_advisory_xact_lock(737753,actor);
 SELECT * INTO STRICT policy FROM assistant_policy WHERE singleton;
 IF NOT policy.enabled THEN RETURN 'disabled'; END IF;
 IF policy.monthly>0 AND
    (SELECT coalesce(sum(calls),0) FROM assistant_usage WHERE user_id=actor
       AND day BETWEEN date_trunc('month',today::timestamp)::date AND today)>=policy.monthly THEN
   RETURN 'limit';
 END IF;
 INSERT INTO assistant_usage(user_id,day,calls) VALUES(actor,today,1)
 ON CONFLICT(day,user_id) DO UPDATE SET calls=assistant_usage.calls+1
 WHERE assistant_usage.calls<coalesce(policy.daily,default_daily);
 IF NOT FOUND THEN RETURN 'limit'; END IF;
 RETURN 'reserved';
END;
$$;

-- A card is scoped to one verified personal activity. Its ticket body stays here.
ALTER TABLE teams_inbox
 ADD COLUMN IF NOT EXISTS external_id text,
 ADD COLUMN IF NOT EXISTS card jsonb;
CREATE TABLE IF NOT EXISTS teams_drafts (
 token uuid PRIMARY KEY DEFAULT gen_random_uuid(), event text UNIQUE NOT NULL REFERENCES teams_inbox ON DELETE CASCADE,
 issue text NOT NULL, expires timestamptz NOT NULL DEFAULT now()+interval '30 minutes'
);
CREATE INDEX IF NOT EXISTS teams_expiry ON teams_drafts(expires);
CREATE TABLE IF NOT EXISTS teams_subscriptions (
 id serial PRIMARY KEY, tenant text NOT NULL, bot text NOT NULL,
 ticket int NOT NULL REFERENCES tickets, actor int NOT NULL REFERENCES users,
 service text NOT NULL, conversation text NOT NULL, external_id text NOT NULL,
 UNIQUE(tenant,bot,ticket,actor)
);
CREATE INDEX IF NOT EXISTS teams_by_ticket ON teams_subscriptions(ticket);
ALTER TABLE teams_inbox
 ADD COLUMN IF NOT EXISTS subscription int REFERENCES teams_subscriptions ON DELETE CASCADE,
 ADD COLUMN IF NOT EXISTS reply_id int REFERENCES messages ON DELETE CASCADE,
 ADD COLUMN IF NOT EXISTS reply_author int REFERENCES users;
-- Remove any pre-upgrade queued excerpts. Alerts without a recorded author
-- cannot establish custody at delivery time.
UPDATE teams_inbox SET response=NULL WHERE subscription IS NOT NULL AND reply_author IS NULL AND response IS NOT NULL;
CREATE INDEX IF NOT EXISTS teams_by_subscription ON teams_inbox(subscription) WHERE subscription IS NOT NULL;

CREATE OR REPLACE FUNCTION notify_personal_teams() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO teams_inbox(event,tenant,bot,actor,service,conversation,activity,external_id,subscription,reply_id,reply_author,response)
 SELECT 'reply:' || s.id || ':' || NEW.id, s.tenant,s.bot,s.actor,s.service,s.conversation,'',s.external_id,s.id,NEW.id,NEW.author_id,'public-reply'
 FROM teams_subscriptions s JOIN tickets t ON t.id=s.ticket
 JOIN users u ON u.id=NEW.author_id AND u.role<>'requester'
 WHERE s.ticket=NEW.ticket_id AND s.actor=t.requester_id AND s.actor<>NEW.author_id AND t.merged_into IS NULL;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS teams_public_reply ON messages;
CREATE TRIGGER teams_public_reply AFTER INSERT ON messages FOR EACH ROW
 WHEN (NOT NEW.internal) EXECUTE FUNCTION notify_personal_teams();

-- Internal publication never implies external customer access.
ALTER TABLE portal_catalog ADD COLUMN IF NOT EXISTS external boolean NOT NULL DEFAULT false CHECK (NOT external OR published);

-- Server-side metadata for confirmed Teams assistant handoffs. Existing cards stay usable.
ALTER TABLE teams_drafts ADD COLUMN IF NOT EXISTS handoff jsonb;

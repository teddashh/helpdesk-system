CREATE TABLE IF NOT EXISTS office_calendar(
 id boolean PRIMARY KEY DEFAULT true CHECK(id),zone text NOT NULL DEFAULT 'UTC',
 days integer[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}' CHECK(cardinality(days)>0), start_hour int NOT NULL DEFAULT 0,end_hour int NOT NULL DEFAULT 24,
 holidays date[] NOT NULL DEFAULT '{}',pause boolean DEFAULT false,response int NOT NULL DEFAULT 60,CHECK(start_hour<end_hour));
INSERT INTO office_calendar DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS reply_due timestamptz, ADD COLUMN IF NOT EXISTS first_reply timestamptz,
 ADD COLUMN IF NOT EXISTS paused_at timestamptz, ADD COLUMN IF NOT EXISTS held interval NOT NULL DEFAULT interval '0';
CREATE TABLE IF NOT EXISTS desk_teams(id serial PRIMARY KEY,name text UNIQUE NOT NULL,members int[] NOT NULL);
CREATE TABLE IF NOT EXISTS desk_rules(id serial PRIMARY KEY,name text UNIQUE NOT NULL,event text NOT NULL,contains text NOT NULL,team int REFERENCES desk_teams,owner int REFERENCES users,priority text,status text,reply text);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS imported_at timestamptz,
 ADD COLUMN IF NOT EXISTS source_created_at timestamptz, ADD COLUMN IF NOT EXISTS source_resolved_at timestamptz,
 ADD COLUMN IF NOT EXISTS group_id int REFERENCES desk_teams;
ALTER TABLE desk_rules ADD COLUMN IF NOT EXISTS match_field text NOT NULL DEFAULT 'header',
 ADD COLUMN IF NOT EXISTS category text, ADD COLUMN IF NOT EXISTS position int NOT NULL DEFAULT 100;
ALTER TABLE sla ADD COLUMN IF NOT EXISTS response_minutes int CHECK(response_minutes BETWEEN 1 AND 10080);
CREATE OR REPLACE FUNCTION rule_matches(r desk_rules, title text, topic text, description text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT (r.category IS NULL OR lower(topic)=lower(r.category)) AND strpos(lower(
   CASE r.match_field WHEN 'subject' THEN title WHEN 'body' THEN description
   WHEN 'any' THEN title||' '||topic||' '||description ELSE title||' '||topic END
 ),lower(r.contains))>0
$$;
CREATE OR REPLACE FUNCTION desk_routing(title text, topic text, description text)
RETURNS SETOF desk_rules LANGUAGE sql STABLE AS $$
 SELECT * FROM desk_rules r WHERE r.event='created' AND rule_matches(r,title,topic,description)
 ORDER BY r.position,r.id LIMIT 1
$$;
CREATE TABLE IF NOT EXISTS rule_runs(rule_id int REFERENCES desk_rules ON DELETE CASCADE,ticket_id int REFERENCES tickets,at timestamptz DEFAULT now(),PRIMARY KEY(rule_id,ticket_id));
CREATE INDEX IF NOT EXISTS active_first_due ON tickets(reply_due) WHERE first_reply IS NULL AND paused_at IS NULL;
CREATE OR REPLACE FUNCTION office_due(origin timestamptz, budget interval, c office_calendar)
RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE day_key date := (origin AT TIME ZONE c.zone)::date; first_slot timestamptz; last_slot timestamptz;
BEGIN
 IF c.start_hour=0 AND c.end_hour=24 AND cardinality(c.days)=7 AND cardinality(c.holidays)=0 THEN RETURN origin+budget; END IF;
 LOOP
  IF extract(isodow from day_key)::int=ANY(c.days) AND NOT(day_key=ANY(c.holidays)) THEN
   first_slot:=greatest(origin,(day_key + make_interval(hours=>c.start_hour)) AT TIME ZONE c.zone);
   last_slot:=(day_key + make_interval(hours=>c.end_hour)) AT TIME ZONE c.zone;
   IF first_slot<last_slot THEN
    IF first_slot+budget<=last_slot THEN RETURN first_slot+budget; END IF;
    budget:=budget-(last_slot-first_slot);
   END IF;
  END IF;
  day_key:=day_key+1;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION office_hold(started timestamptz, finished timestamptz, c office_calendar)
RETURNS interval LANGUAGE sql STABLE AS $$
 SELECT coalesce(sum(greatest(interval '0',
 least(finished,(d+make_interval(hours=>c.end_hour)) AT TIME ZONE c.zone)
 -greatest(started,(d+make_interval(hours=>c.start_hour)) AT TIME ZONE c.zone))),interval '0')
 FROM generate_series(date_trunc('day',started AT TIME ZONE c.zone),finished AT TIME ZONE c.zone,interval '1 day') d
 WHERE extract(isodow from d)::int=ANY(c.days) AND NOT(d::date=ANY(c.holidays))
$$;
CREATE OR REPLACE FUNCTION rule_owner(individual int, group_id int) RETURNS int LANGUAGE sql STABLE AS $$
 SELECT u.id FROM users u WHERE u.active AND u.role<>'requester'
 AND (u.id=individual OR EXISTS(SELECT 1 FROM desk_teams g WHERE g.id=group_id AND u.id=ANY(g.members)))
 ORDER BY (SELECT count(*) FROM tickets WHERE assignee_id=u.id AND status IN ('Open','Pending')),u.id LIMIT 1
$$;
CREATE INDEX IF NOT EXISTS owner_load ON tickets(assignee_id) WHERE status IN ('Open','Pending');
CREATE OR REPLACE FUNCTION desk_clock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c office_calendar; rule desk_rules; remaining interval; extra interval;
BEGIN
 IF TG_OP='INSERT' AND new.reply_due IS NOT NULL THEN RETURN new; END IF;
 SELECT * INTO c FROM office_calendar;
 IF TG_OP='INSERT' THEN
  SELECT * INTO rule FROM desk_routing(new.subject,new.category,new.body)
   WHERE new.imported_at IS NULL AND current_setting('relay.importing',true) IS DISTINCT FROM 'on';
  IF FOUND THEN
   new.group_id:=coalesce(new.group_id,rule.team);
   new.assignee_id:=coalesce(new.assignee_id,rule_owner(rule.owner,rule.team));
   new.priority:=coalesce(rule.priority,new.priority);
  END IF;

 ELSIF old.paused_at IS NOT NULL AND new.status<>'Pending' THEN
  extra:=office_hold(old.paused_at,now(),c);
  new.held:=old.held+extra;
  IF old.due_at>old.paused_at THEN new.due_at:=office_due(old.due_at,extra,c); END IF;
  IF old.reply_due>old.paused_at AND old.first_reply IS NULL THEN new.reply_due:=office_due(old.reply_due,extra,c); END IF;
  new.paused_at:=NULL;
 END IF;
 IF TG_OP='INSERT' OR old.priority<>new.priority THEN
  SELECT make_interval(hours=>hours)+new.held INTO remaining FROM sla WHERE priority=new.priority;
  new.due_at:=office_due(coalesce(new.imported_at,new.created_at),remaining,c);
  IF new.first_reply IS NULL THEN
   SELECT make_interval(mins=>coalesce(response_minutes,c.response))+new.held INTO remaining FROM sla WHERE priority=new.priority;
   new.reply_due:=office_due(coalesce(new.imported_at,new.created_at),remaining,c);
  END IF;
 END IF;
 IF c.pause AND new.status='Pending' THEN new.paused_at:=coalesce(new.paused_at,now()); END IF;
 RETURN new;
END $$;
CREATE OR REPLACE TRIGGER desk_clock BEFORE INSERT OR UPDATE OF priority,status ON tickets FOR EACH ROW EXECUTE FUNCTION desk_clock();
CREATE OR REPLACE FUNCTION desk_response() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT new.internal THEN
  UPDATE tickets SET first_reply=new.created_at WHERE id=new.ticket_id AND first_reply IS NULL AND requester_id<>new.author_id AND EXISTS(SELECT 1 FROM users WHERE id=new.author_id AND role<>'requester');
  UPDATE tickets SET status='Open',version=version+1,updated_at=now() WHERE id=new.ticket_id AND requester_id=new.author_id AND status='Pending' AND merged_into IS NULL AND current_setting('relay.importing',true) IS DISTINCT FROM 'on';
 END IF;
 RETURN new;
END $$;
CREATE OR REPLACE TRIGGER desk_response AFTER INSERT ON messages FOR EACH ROW EXECUTE FUNCTION desk_response();

-- Existing conversations predate response targets. Do not invent historical breaches.
UPDATE tickets t SET first_reply=(
 SELECT min(m.created_at) FROM messages m JOIN users u ON u.id=m.author_id
 WHERE m.ticket_id=t.id AND NOT m.internal AND m.author_id<>t.requester_id AND u.role<>'requester'
) WHERE t.reply_due IS NULL AND t.first_reply IS NULL
 AND EXISTS (SELECT 1 FROM messages m JOIN users u ON u.id=m.author_id WHERE m.ticket_id=t.id AND NOT m.internal AND m.author_id<>t.requester_id AND u.role<>'requester');
UPDATE tickets t SET reply_due=office_due(now(),make_interval(mins=>c.response),c)
 FROM office_calendar c WHERE t.reply_due IS NULL AND t.first_reply IS NULL AND t.status IN ('Open','Pending');

ALTER TABLE tickets ADD COLUMN IF NOT EXISTS activity int NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS external_number text;
CREATE TABLE IF NOT EXISTS ticket_reads(
 ticket_id int REFERENCES tickets ON DELETE CASCADE,
 user_id int REFERENCES users ON DELETE CASCADE, activity int NOT NULL,
 PRIMARY KEY(ticket_id,user_id)
);
CREATE INDEX IF NOT EXISTS ticket_groups ON tickets(group_id) WHERE group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ticket_source_number ON tickets(external_number) WHERE external_number IS NOT NULL;
CREATE OR REPLACE FUNCTION ticket_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN new.activity:=old.activity+1; END IF;
 RETURN new;
END $$;
CREATE OR REPLACE TRIGGER ticket_activity BEFORE INSERT OR UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION ticket_activity();
CREATE OR REPLACE FUNCTION message_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE tickets SET activity=activity+1 WHERE id=coalesce(new.ticket_id,old.ticket_id);
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER message_activity AFTER INSERT OR UPDATE OR DELETE ON messages FOR EACH ROW EXECUTE FUNCTION message_activity();

CREATE TABLE IF NOT EXISTS desk_views (
 id serial PRIMARY KEY, owner int NOT NULL REFERENCES users ON DELETE CASCADE,
 queue text NOT NULL, name text NOT NULL, criteria jsonb NOT NULL,
 UNIQUE (owner,queue,name)
);
CREATE TABLE IF NOT EXISTS desk_watches (
 ticket int REFERENCES tickets ON DELETE CASCADE,
 agent int REFERENCES users ON DELETE CASCADE,
 seen int NOT NULL,
 PRIMARY KEY(ticket,agent)
);
CREATE INDEX IF NOT EXISTS watches_by_agent ON desk_watches(agent,ticket);
CREATE TABLE IF NOT EXISTS desk_incidents (
 id serial PRIMARY KEY, title text NOT NULL, version int NOT NULL DEFAULT 1,
 impact text NOT NULL DEFAULT '', cause text NOT NULL DEFAULT '', workaround text NOT NULL DEFAULT '',
 resolved boolean NOT NULL DEFAULT false, creator int NOT NULL REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS desk_incident_members (
 incident int REFERENCES desk_incidents, ticket int REFERENCES tickets,
 released boolean NOT NULL DEFAULT false, PRIMARY KEY(incident,ticket)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_incident ON desk_incident_members(ticket) WHERE NOT released;
CREATE INDEX IF NOT EXISTS incidents_by_ticket ON desk_incident_members(ticket,incident DESC);
CREATE TABLE IF NOT EXISTS desk_incident_updates (
 incident int REFERENCES desk_incidents, revision int NOT NULL,
 actor int NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),
 body text NOT NULL, posted int NOT NULL, PRIMARY KEY(incident,revision)
);

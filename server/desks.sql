-- The primary schema owns credentials and membership. Desk schemas never inherit it.
CREATE TABLE IF NOT EXISTS service_desks (
 id serial PRIMARY KEY, name text NOT NULL, prefix text NOT NULL UNIQUE,
 namespace text UNIQUE CHECK(namespace ~ '^service_[0-9a-f]{32}$'),
 template text NOT NULL, inventory boolean NOT NULL, knowledge boolean NOT NULL,
 mail text UNIQUE, categories text[], version int NOT NULL DEFAULT 1,
 CHECK((id=1)=(namespace IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS desk_title ON service_desks(lower(name));
CREATE TABLE IF NOT EXISTS desk_members (
 desk_id int REFERENCES service_desks NOT NULL CHECK(desk_id>1),
 user_id int REFERENCES users NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','agent','requester')),
 PRIMARY KEY(desk_id,user_id)
);
CREATE INDEX IF NOT EXISTS desk_members_lookup ON desk_members(user_id);
-- A disabled account must stop receiving queued mail even without a fresh login.
CREATE OR REPLACE FUNCTION mirror_member_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ns text;
BEGIN
 FOR ns IN SELECT namespace FROM service_desks d JOIN desk_members m ON m.desk_id=d.id WHERE m.user_id=new.id LOOP
   EXECUTE format('UPDATE %I.users SET active=$1,name=$2,email=$3,version=version+1 WHERE id=$4',ns)
   USING new.active,new.name,new.email,new.id;
 END LOOP;
 RETURN new;
END $$;
CREATE OR REPLACE TRIGGER mirror_member_identity AFTER UPDATE OF active,name,email ON users
 FOR EACH ROW WHEN ((OLD.active,OLD.name,OLD.email) IS DISTINCT FROM (NEW.active,NEW.name,NEW.email))
 EXECUTE FUNCTION mirror_member_identity();

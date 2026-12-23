CREATE TABLE IF NOT EXISTS portal_grants (
 user_id int PRIMARY KEY REFERENCES users,
 version int NOT NULL DEFAULT 1,
 grants jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_catalog (
 id serial PRIMARY KEY, name text UNIQUE NOT NULL, description text NOT NULL,
 fields jsonb NOT NULL, published boolean NOT NULL, version int NOT NULL DEFAULT 1
);

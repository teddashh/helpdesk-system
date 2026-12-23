CREATE TABLE IF NOT EXISTS portal_grants (
 user_id int PRIMARY KEY REFERENCES users,
 version int NOT NULL DEFAULT 1,
 grants jsonb NOT NULL
);

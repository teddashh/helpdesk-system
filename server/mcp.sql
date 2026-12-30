-- Each desk owns its own capabilities. Rotating a key cancels its pending requests.
CREATE TABLE IF NOT EXISTS mcp_keys (
  owner int PRIMARY KEY REFERENCES users,
  owner_version int NOT NULL,
  token_hash text UNIQUE NOT NULL,
  tickets boolean NOT NULL,
  proposals boolean NOT NULL CHECK (NOT proposals OR tickets),
  expires timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE TABLE IF NOT EXISTS mcp_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner int NOT NULL REFERENCES mcp_keys(owner) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  context jsonb NOT NULL,
  expires timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX IF NOT EXISTS mcp_pending ON mcp_proposals(owner, expires);

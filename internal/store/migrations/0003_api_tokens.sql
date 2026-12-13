-- Personal API tokens (REST /api/v1 and MCP). Only the hash is stored. A revoked token
-- keeps its row, so the audit trail still says which one it was.
CREATE TABLE api_tokens (
    id           uuid PRIMARY KEY,
    user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name         text NOT NULL,
    hash         bytea NOT NULL UNIQUE,
    hint         text NOT NULL,
    scopes       text[] NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    last_used_at timestamptz,
    revoked_at   timestamptz
);
CREATE INDEX api_tokens_user_idx ON api_tokens (user_id);

-- One row per call made with a known token. scene_id is not a reference: the trail
-- outlives the drawing.
CREATE TABLE api_calls (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at          timestamptz NOT NULL DEFAULT now(),
    token_id    uuid NOT NULL REFERENCES api_tokens (id) ON DELETE CASCADE,
    method      text NOT NULL,
    route       text NOT NULL,
    tool        text NOT NULL DEFAULT '',
    scene_id    text NOT NULL DEFAULT '',
    status      integer NOT NULL,
    duration_ms integer NOT NULL
);
CREATE INDEX api_calls_token_idx ON api_calls (token_id, id DESC);
CREATE INDEX api_calls_at_idx ON api_calls (at);

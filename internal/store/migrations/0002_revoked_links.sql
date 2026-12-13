-- A revoked link leaves share_links, as before, and its token is remembered here so
-- the page can say "revoked". Kept apart on purpose: an image from before this table
-- reads only share_links, so falling back to it cannot bring a revoked link back.
CREATE TABLE revoked_links (
    token      text PRIMARY KEY,
    scene_id   uuid NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    revoked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX revoked_links_scene_idx ON revoked_links (scene_id);

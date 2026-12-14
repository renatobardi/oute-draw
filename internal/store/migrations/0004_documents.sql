-- The document of a scene, as an append-only log of binary CRDT updates (Yjs). Updates
-- commute and repeat safely, so the server stores and serves them without reading them.
-- A client with the whole log replaces it by one equivalent update now and then.
CREATE TABLE scene_doc_updates (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scene_id   uuid NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    data       bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scene_doc_updates_scene_idx ON scene_doc_updates (scene_id, id);

-- Multi-tenant, passo 1 de 3 (#274, épico #273): só expande. Cria workspaces e memberships
-- e põe workspace_id, ainda anulável, em toda tabela de dado de cliente. Nenhuma query
-- muda neste passo: o binário anterior não cita estas colunas nem estas tabelas, e segue
-- lendo e gravando como antes. O preenchimento e o NOT NULL vêm nos passos 2 e 3.
CREATE TABLE workspaces (
    id         uuid PRIMARY KEY,
    -- O slug vai no endereço (/w/<slug>): minúsculas, dígitos e hífen, de 3 a 40, sem hífen
    -- nas pontas. Os nomes reservados são conferidos no app (store.ValidSlug).
    slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
    name       text NOT NULL CHECK (name <> '' AND char_length(name) <= 200),
    plan       text NOT NULL DEFAULT 'free',
    status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleting')),
    created_by uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Quem entra em qual workspace, e com que papel. O papel passa a ser da associação;
-- users.role continua valendo até o passo 3.
CREATE TABLE memberships (
    workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role         text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

-- As filhas de scenes também levam a coluna, para a política do banco (#275) não depender
-- de junção. O índice simples serve à cascata de apagar um workspace; os compostos das
-- listagens entram com as queries, em #275, medidos contra a base.
ALTER TABLE collections       ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE scenes            ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE scene_files       ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE scene_versions    ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE scene_doc_updates ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE share_links       ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE revoked_links     ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE embed_tokens      ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE comments          ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE comment_mentions  ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE team_icons        ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE team_style        ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE api_tokens        ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;
ALTER TABLE api_calls         ADD COLUMN workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE;

CREATE INDEX collections_workspace_idx       ON collections (workspace_id);
CREATE INDEX scenes_workspace_idx            ON scenes (workspace_id);
CREATE INDEX scene_files_workspace_idx       ON scene_files (workspace_id);
CREATE INDEX scene_versions_workspace_idx    ON scene_versions (workspace_id);
CREATE INDEX scene_doc_updates_workspace_idx ON scene_doc_updates (workspace_id);
CREATE INDEX share_links_workspace_idx       ON share_links (workspace_id);
CREATE INDEX revoked_links_workspace_idx     ON revoked_links (workspace_id);
CREATE INDEX embed_tokens_workspace_idx      ON embed_tokens (workspace_id);
CREATE INDEX comments_workspace_idx          ON comments (workspace_id);
CREATE INDEX comment_mentions_workspace_idx  ON comment_mentions (workspace_id);
CREATE INDEX team_icons_workspace_idx        ON team_icons (workspace_id);
CREATE INDEX team_style_workspace_idx        ON team_style (workspace_id);
CREATE INDEX api_tokens_workspace_idx        ON api_tokens (workspace_id);
CREATE INDEX api_calls_workspace_idx         ON api_calls (workspace_id);

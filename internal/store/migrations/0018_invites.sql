-- Multi-tenant (#278, épico #273): convites. Quem administra um workspace convida uma pessoa
-- pelo e-mail, com um papel. O convite é um token de uso único, do qual só o hash é
-- guardado (como nos tokens de API), preso ao e-mail convidado e com validade. Aceito, vira
-- uma associação e a linha sai.
CREATE TABLE invites (
    id           uuid PRIMARY KEY,
    workspace_id uuid NOT NULL DEFAULT (nullif(current_setting('app.workspace_id', true), '')::uuid)
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    -- Em minúsculas: é comparado com o e-mail do login, que o app também guarda assim.
    email        text NOT NULL CHECK (email = lower(email) AND email <> '' AND char_length(email) <= 254),
    -- Ninguém é convidado a dono: a posse se transfere entre membros.
    role         text NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
    token_hash   bytea NOT NULL UNIQUE,
    invited_by   uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    -- Um convite por pessoa por workspace: convidar de novo troca o token e a validade.
    UNIQUE (workspace_id, email)
);

-- A mesma política das outras tabelas de workspace (migração 0014).
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON invites
    USING (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'))
    WITH CHECK (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'));

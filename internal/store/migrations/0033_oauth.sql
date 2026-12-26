-- Conectar por OAuth (#366, épico #365): um cliente MCP se registra sozinho, a pessoa autoriza
-- numa tela, e o que sai é uma linha de api_tokens como as outras, só que com um token de
-- acesso de vida curta e um de renovação que troca a cada uso. Tudo o que já vale para um
-- token vale para ela: um workspace, o teto do papel atual, a revogação e a trilha.

-- Um cliente é de quem o registrou, não de um workspace: ele se registra antes de alguém
-- escolher um. Não tem segredo: a prova de cada pedido é o PKCE.
CREATE TABLE oauth_clients (
    id            uuid PRIMARY KEY,
    -- Escrito pelo cliente: é texto de fora, e as telas o mostram como texto.
    name          text NOT NULL CHECK (char_length(name) <= 100),
    redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
    created_at    timestamptz NOT NULL DEFAULT now(),
    -- Quando alguém o autorizou pela última vez; vazio enquanto ninguém o fez.
    approved_at   timestamptz
);
CREATE INDEX oauth_clients_created_idx ON oauth_clients (created_at);

-- O código de autorização: uso único e vida de minutos. Só o hash é guardado.
CREATE TABLE oauth_codes (
    hash         bytea PRIMARY KEY CHECK (length(hash) = 32),
    workspace_id uuid NOT NULL DEFAULT (nullif(current_setting('app.workspace_id', true), '')::uuid)
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    client_id    uuid NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    scopes       text[] NOT NULL,
    redirect_uri text NOT NULL,
    -- O desafio do PKCE (S256), como o cliente o mandou.
    challenge    text NOT NULL,
    expires_at   timestamptz NOT NULL,
    used_at      timestamptz,
    -- A conexão que saiu dele: um código apresentado duas vezes a derruba.
    token_id     uuid
);
CREATE INDEX oauth_codes_workspace_idx ON oauth_codes (workspace_id);
CREATE INDEX oauth_codes_expires_idx ON oauth_codes (expires_at);

-- A mesma política das outras tabelas de workspace (migração 0014).
ALTER TABLE oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON oauth_codes
    USING (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'))
    WITH CHECK (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'));

-- Uma conexão é um token com cliente. hash é o token de acesso em vigor, que vence em
-- access_expires_at; expires_at continua sendo até quando a conexão vale. Colunas vazias
-- num token colado, que segue como era.
ALTER TABLE api_tokens
    ADD COLUMN client_id         uuid REFERENCES oauth_clients (id),
    ADD COLUMN access_expires_at timestamptz,
    ADD COLUMN refresh_hash      bytea UNIQUE,
    -- O token de renovação anterior: quem o apresenta de novo derruba a conexão.
    ADD COLUMN refresh_prev      bytea,
    ADD CONSTRAINT api_tokens_oauth_whole CHECK ((client_id IS NULL) = (access_expires_at IS NULL)
        AND (client_id IS NULL) = (refresh_hash IS NULL) AND (client_id IS NOT NULL OR refresh_prev IS NULL));
CREATE INDEX api_tokens_client_idx ON api_tokens (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX api_tokens_refresh_prev_idx ON api_tokens (refresh_prev) WHERE refresh_prev IS NOT NULL;

-- Auditoria e registro de acesso (#296, épico #286).
--
-- audit_events: quem fez o quê no workspace. Só recebe linhas; nenhuma muda. Não guarda o
-- nome nem o e-mail de ninguém, nem o conteúdo ou o título de um desenho: os nomes são
-- resolvidos na leitura, e somem com a conta e com o desenho. A lista de ações é do app
-- (internal/server/audit.go), conferida em teste; aqui se confere só a forma, para que uma
-- ação nova não precise de migração.
CREATE TABLE audit_events (
    id           uuid PRIMARY KEY,
    workspace_id uuid NOT NULL DEFAULT (nullif(current_setting('app.workspace_id', true), '')::uuid)
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    -- Nulo: a conta foi excluída.
    actor_id     uuid REFERENCES users (id) ON DELETE SET NULL,
    action       text NOT NULL CHECK (action ~ '^[a-z_]{1,30}\.[a-z_]{1,30}$'),
    target_kind  text NOT NULL DEFAULT '' CHECK (target_kind ~ '^[a-z_]{0,30}$'),
    -- Sem referência: o registro fica depois de o alvo sair.
    target_id    uuid,
    detail       jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object' AND length(detail::text) <= 1000),
    ip           inet,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_page_idx ON audit_events (workspace_id, created_at DESC, id DESC);
CREATE INDEX audit_events_actor_idx ON audit_events (actor_id);
-- Para o expurgo. BRIN: as linhas chegam em ordem de data, e assim a listagem de um workspace
-- não tem como escolher este índice e atravessar os registros dos outros.
CREATE INDEX audit_events_age_idx ON audit_events USING brin (created_at);

-- As exceções: as cascatas (profundidade de gatilho maior que 1), em que o workspace apagado
-- leva os registros dele e a conta excluída só deixa de ser citada; e o expurgo, que só
-- alcança o que passou dos 6 meses.
CREATE OR REPLACE FUNCTION audit_events_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF pg_trigger_depth() > 1 OR OLD.created_at < now() - interval '6 months' THEN
            RETURN OLD;
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF pg_trigger_depth() > 1 AND NEW.actor_id IS NULL
            AND (to_jsonb(NEW) - 'actor_id') = (to_jsonb(OLD) - 'actor_id') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'audit_events is append-only';
END
$$;
CREATE TRIGGER audit_events_frozen BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION audit_events_frozen();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION audit_events_frozen();

-- A mesma política das outras tabelas de workspace (migração 0014).
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON audit_events
    USING (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'))
    WITH CHECK (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'));

-- access_log: o registro de acesso à aplicação (Marco Civil, art. 15), por 6 meses. É da
-- pessoa, não de um workspace. Uma linha por conta (ou link) e IP em cada hora. A conta é o
-- HMAC do e-mail com o segredo do servidor, como em ai_grant_accounts: fica depois de a
-- conta sair, sem guardar o endereço. Como consultar: docs/auditoria.md.
CREATE TABLE access_log (
    hour        timestamptz NOT NULL,
    account_key bytea,
    -- Quem entra por link não tem conta: fica o link. Sem referência, porque o link sai antes.
    link_id     uuid,
    ip          inet NOT NULL,
    -- O primeiro acesso daquela hora.
    at          timestamptz NOT NULL,
    CHECK ((account_key IS NULL) <> (link_id IS NULL))
);
CREATE UNIQUE INDEX access_log_account_idx ON access_log (account_key, hour, ip) WHERE account_key IS NOT NULL;
CREATE UNIQUE INDEX access_log_link_idx ON access_log (link_id, hour, ip) WHERE link_id IS NOT NULL;
CREATE INDEX access_log_at_idx ON access_log USING brin (at);

CREATE OR REPLACE FUNCTION access_log_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.at < now() - interval '6 months' THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'access_log is append-only';
END
$$;
CREATE TRIGGER access_log_frozen BEFORE UPDATE OR DELETE ON access_log
    FOR EACH ROW EXECUTE FUNCTION access_log_frozen();
CREATE TRIGGER access_log_no_truncate BEFORE TRUNCATE ON access_log
    FOR EACH STATEMENT EXECUTE FUNCTION access_log_frozen();

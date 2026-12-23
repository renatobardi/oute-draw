-- Admin da plataforma (#283, épico #273): suspender, reativar e marcar para exclusão um
-- workspace. Só expande: o binário anterior não cita a coluna nem a tabela.

-- Quando a plataforma suspendeu. Fica preenchida enquanto o workspace está em exclusão, para
-- que cancelar a exclusão devolva um workspace suspenso ao estado em que estava.
ALTER TABLE workspaces ADD COLUMN suspended_at timestamptz;
UPDATE workspaces SET suspended_at = now() WHERE status = 'suspended';

-- O registro do que os admins da plataforma fazem. Só recebe linhas, e nenhuma sai: não há
-- expurgo. Não referencia o workspace nem a pessoa, porque sobrevive aos dois: guarda o id e
-- o endereço do workspace, e o e-mail do admin. A coluna não se chama workspace_id de
-- propósito: a tabela é da plataforma, não do workspace.
CREATE TABLE platform_events (
    id             uuid PRIMARY KEY,
    admin_email    text NOT NULL CHECK (admin_email <> ''),
    action         text NOT NULL CHECK (action ~ '^platform\.[a-z_]{1,30}$'),
    target_id      uuid NOT NULL,
    target_slug    text NOT NULL,
    reason         text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_events_target_idx ON platform_events (target_id, created_at);

CREATE OR REPLACE FUNCTION platform_events_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'platform_events is append-only';
END
$$;
CREATE TRIGGER platform_events_frozen BEFORE UPDATE OR DELETE ON platform_events
    FOR EACH ROW EXECUTE FUNCTION platform_events_frozen();
CREATE TRIGGER platform_events_no_truncate BEFORE TRUNCATE ON platform_events
    FOR EACH STATEMENT EXECUTE FUNCTION platform_events_frozen();

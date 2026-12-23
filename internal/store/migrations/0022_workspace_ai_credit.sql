-- Crédito de IA por workspace (#281, épico #273; decisão do Bardi de 23/12/2026): US$ 1,00
-- por workspace, uma vez, dividido entre os membros. Substitui o crédito por pessoa.
--
-- São tabelas novas, e não as de 0007 alteradas: o binário anterior continua lendo e
-- gravando nas dele, e uma volta atrás encontra os saldos por pessoa como estavam. As
-- antigas (ai_credit_balances, ai_credit_entries, ai_credit_holds) saem numa migração
-- futura. Os saldos por pessoa não são somados ao do workspace.
CREATE TABLE workspace_ai_balances (
    workspace_id  uuid PRIMARY KEY DEFAULT (nullif(current_setting('app.workspace_id', true), '')::uuid)
                  REFERENCES workspaces (id) ON DELETE CASCADE,
    balance_micro bigint NOT NULL
);

-- O razão: a fonte do saldo. user_id é quem fez o pedido; quem exclui a conta some daqui,
-- e o gasto fica.
CREATE TABLE workspace_ai_entries (
    id                 uuid PRIMARY KEY,
    workspace_id       uuid NOT NULL DEFAULT (nullif(current_setting('app.workspace_id', true), '')::uuid)
                       REFERENCES workspaces (id) ON DELETE CASCADE,
    user_id            uuid REFERENCES users (id) ON DELETE SET NULL,
    kind               text NOT NULL CHECK (kind IN ('grant', 'debit')),
    amount_micro       bigint NOT NULL CHECK ((kind = 'grant' AND amount_micro > 0) OR (kind = 'debit' AND amount_micro < 0)),
    response_id        text,
    model              text,
    input_tokens       bigint,
    output_tokens      bigint,
    cache_read_tokens  bigint,
    cache_write_tokens bigint,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspace_ai_entries_idx ON workspace_ai_entries (workspace_id, created_at);
CREATE INDEX workspace_ai_entries_user_idx ON workspace_ai_entries (user_id);
-- Uma vez por workspace: duas pessoas na primeira visita não creditam duas vezes.
CREATE UNIQUE INDEX workspace_ai_one_grant ON workspace_ai_entries (workspace_id) WHERE kind = 'grant';

-- Reserva de uma chamada em andamento, como na 0007.
CREATE TABLE workspace_ai_holds (
    id           uuid PRIMARY KEY,
    workspace_id uuid NOT NULL DEFAULT (nullif(current_setting('app.workspace_id', true), '')::uuid)
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    amount_micro bigint NOT NULL CHECK (amount_micro > 0),
    expires_at   timestamptz NOT NULL
);
CREATE INDEX workspace_ai_holds_idx ON workspace_ai_holds (workspace_id);

-- Lançamento não se altera nem se apaga. As exceções são as cascatas (profundidade de
-- gatilho maior que 1): o workspace apagado leva os dele, e a conta excluída só deixa de
-- ser citada.
CREATE OR REPLACE FUNCTION workspace_ai_entries_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF pg_trigger_depth() > 1 THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        IF NEW.user_id IS NULL AND (to_jsonb(NEW) - 'user_id') = (to_jsonb(OLD) - 'user_id') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'workspace_ai_entries is append-only';
END
$$;
CREATE TRIGGER workspace_ai_entries_frozen BEFORE UPDATE OR DELETE ON workspace_ai_entries
    FOR EACH ROW EXECUTE FUNCTION workspace_ai_entries_frozen();

-- A mesma política das outras tabelas de workspace (migração 0014).
ALTER TABLE workspace_ai_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_ai_balances FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON workspace_ai_balances
    USING (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'))
    WITH CHECK (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'));
ALTER TABLE workspace_ai_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_ai_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON workspace_ai_entries
    USING (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'))
    WITH CHECK (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'));
ALTER TABLE workspace_ai_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_ai_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON workspace_ai_holds
    USING (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'))
    WITH CHECK (workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on'));

-- Teto de gasto por conta: criar um workspace, gastar o crédito, apagar e criar outro não
-- pode render crédito para sempre. Cada workspace criado com crédito deixa aqui uma linha
-- da conta que o criou, e ela fica depois de o workspace, ou a própria conta, sair. A conta
-- é um HMAC do e-mail com o segredo do servidor: daqui não se tira o e-mail.
CREATE TABLE ai_grant_accounts (
    id          uuid PRIMARY KEY,
    account_key bytea NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_grant_accounts_key_idx ON ai_grant_accounts (account_key);

-- false: o workspace foi criado por uma conta que já usou os créditos dela, e não recebe.
ALTER TABLE workspaces ADD COLUMN ai_grant boolean NOT NULL DEFAULT true;

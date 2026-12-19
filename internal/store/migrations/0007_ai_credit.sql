-- Crédito de IA por pessoa (#146). O saldo é uma cópia do razão para a conta ser uma
-- linha só; o razão (ai_credit_entries) é a fonte e não se altera depois de escrito.
CREATE TABLE ai_credit_balances (
    user_id       uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    balance_micro bigint NOT NULL
);

-- Valores em micro-dólares (1 US$ = 1 000 000). Crédito inicial é positivo e débito é negativo.
CREATE TABLE ai_credit_entries (
    id                 uuid PRIMARY KEY,
    user_id            uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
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
CREATE INDEX ai_credit_entries_user_idx ON ai_credit_entries (user_id, created_at);
-- Uma vez por pessoa: duas requisições na primeira visita não creditam duas vezes.
CREATE UNIQUE INDEX ai_credit_one_grant ON ai_credit_entries (user_id) WHERE kind = 'grant';

-- Reserva de uma chamada em andamento: sem ela, duas chamadas ao mesmo tempo gastariam o
-- mesmo saldo. Expira sozinha se o processo cair no meio da chamada.
CREATE TABLE ai_credit_holds (
    id           uuid PRIMARY KEY,
    user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    amount_micro bigint NOT NULL CHECK (amount_micro > 0),
    expires_at   timestamptz NOT NULL
);
CREATE INDEX ai_credit_holds_user_idx ON ai_credit_holds (user_id);

-- A chave própria da pessoa, cifrada pelo app (AES-256-GCM, DRAW_SECRET_KEY). O banco
-- nunca vê o texto: hint guarda só os 4 últimos caracteres.
CREATE TABLE ai_user_keys (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    ciphertext bytea NOT NULL,
    hint       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Lançamento não se altera. Apagar só vale em cascata, quando a pessoa sai (profundidade
-- de gatilho maior que 1); um DELETE direto é recusado.
CREATE OR REPLACE FUNCTION ai_credit_entries_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'ai_credit_entries is append-only';
END
$$;
CREATE TRIGGER ai_credit_entries_frozen BEFORE UPDATE OR DELETE ON ai_credit_entries
    FOR EACH ROW EXECUTE FUNCTION ai_credit_entries_frozen();

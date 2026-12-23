-- Aceite dos termos e da política de privacidade (#298, épico #286): quem aceitou que versão e
-- quando. É da pessoa, não de um workspace. Só recebe linhas. Sai com a conta: a cascata vale
-- também para a exclusão feita pelo binário anterior, que não conhece a tabela.
CREATE TABLE legal_acceptances (
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- A data da versão (DRAW_LEGAL_VERSION).
    version     date NOT NULL,
    -- SHA-256 do texto das duas páginas como estava publicado.
    text_hash   bytea NOT NULL CHECK (length(text_hash) = 32),
    accepted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, version)
);

-- A exceção é a cascata da conta excluída (profundidade de gatilho maior que 1).
CREATE OR REPLACE FUNCTION legal_acceptances_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF pg_trigger_depth() > 1 THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'legal_acceptances is append-only';
END
$$;
CREATE TRIGGER legal_acceptances_frozen BEFORE UPDATE OR DELETE ON legal_acceptances
    FOR EACH ROW EXECUTE FUNCTION legal_acceptances_frozen();
CREATE TRIGGER legal_acceptances_no_truncate BEFORE TRUNCATE ON legal_acceptances
    FOR EACH STATEMENT EXECUTE FUNCTION legal_acceptances_frozen();

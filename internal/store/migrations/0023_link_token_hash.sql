-- Os tokens de link e de incorporação deixam de ficar em claro (#291). Cada linha passa a ter
-- o SHA-256 do token, que é por onde o app procura, e o token cifrado com uma chave que só o
-- servidor tem (internal/store/linktokens.go), para a tela Compartilhar continuar a copiá-lo.
-- O token são 192 bits sorteados: um hash simples basta, não há o que adivinhar.
--
-- Esta migração só amplia. A coluna `token` fica, porque o binário anterior lê por ela:
--   * linha de antes: continua em claro até alguém rodar `oute-draw -links clear`;
--   * linha gravada pelo binário novo: `token` é '' (vazio não casa com endereço nenhum);
--   * linha gravada pelo binário anterior (na troca, ou numa volta atrás): o gatilho abaixo
--     preenche o hash, e o binário novo a encontra.
-- A coluna `token` sai numa migração futura, depois do `clear`.

CREATE OR REPLACE FUNCTION link_token_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.token_hash IS NULL AND NEW.token <> '' THEN
        NEW.token_hash := sha256(convert_to(NEW.token, 'UTF8'));
    END IF;
    -- O binário anterior, ao revogar um link do novo, só tem o '' para lembrar. A revogação
    -- vale (a linha saiu de share_links); não há o que guardar aqui.
    IF TG_TABLE_NAME = 'revoked_links' AND NEW.token_hash IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END
$$;

ALTER TABLE share_links ADD COLUMN token_hash bytea, ADD COLUMN token_sealed bytea;
UPDATE share_links SET token_hash = sha256(convert_to(token, 'UTF8'));
ALTER TABLE share_links ALTER COLUMN token_hash SET NOT NULL, ALTER COLUMN token SET DEFAULT '',
    DROP CONSTRAINT share_links_token_key;
CREATE UNIQUE INDEX share_links_token_hash_idx ON share_links (token_hash);
CREATE UNIQUE INDEX share_links_token_idx ON share_links (token) WHERE token <> '';
CREATE TRIGGER link_token_hash BEFORE INSERT ON share_links FOR EACH ROW EXECUTE FUNCTION link_token_hash();

ALTER TABLE embed_tokens ADD COLUMN token_hash bytea, ADD COLUMN token_sealed bytea;
UPDATE embed_tokens SET token_hash = sha256(convert_to(token, 'UTF8'));
ALTER TABLE embed_tokens ALTER COLUMN token_hash SET NOT NULL, ALTER COLUMN token SET DEFAULT '',
    DROP CONSTRAINT embed_tokens_token_key;
CREATE UNIQUE INDEX embed_tokens_token_hash_idx ON embed_tokens (token_hash);
CREATE UNIQUE INDEX embed_tokens_token_idx ON embed_tokens (token) WHERE token <> '';
CREATE TRIGGER link_token_hash BEFORE INSERT ON embed_tokens FOR EACH ROW EXECUTE FUNCTION link_token_hash();

-- Um link revogado não volta a ser mostrado: basta o hash.
ALTER TABLE revoked_links ADD COLUMN token_hash bytea;
UPDATE revoked_links SET token_hash = sha256(convert_to(token, 'UTF8'));
ALTER TABLE revoked_links ALTER COLUMN token_hash SET NOT NULL, ALTER COLUMN token SET DEFAULT '',
    DROP CONSTRAINT revoked_links_pkey, ADD PRIMARY KEY (token_hash);
CREATE UNIQUE INDEX revoked_links_token_idx ON revoked_links (token) WHERE token <> '';
CREATE TRIGGER link_token_hash BEFORE INSERT ON revoked_links FOR EACH ROW EXECUTE FUNCTION link_token_hash();

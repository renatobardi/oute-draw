-- Chave própria por provedor de IA. Antes havia uma chave por pessoa, sempre do OpenRouter
-- (ai_user_keys). Agora é uma por pessoa e provedor, e ai_user_choice diz qual delas a IA usa
-- e com que modelo (vazio = o padrão do provedor).
CREATE TABLE ai_provider_keys (
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider   text NOT NULL,
    ciphertext bytea NOT NULL,
    hint       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, provider)
);

CREATE TABLE ai_user_choice (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    provider   text NOT NULL,
    model      text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO ai_provider_keys (user_id, provider, ciphertext, hint, created_at, updated_at)
    SELECT user_id, 'openrouter', ciphertext, hint, created_at, updated_at FROM ai_user_keys;
INSERT INTO ai_user_choice (user_id, provider) SELECT user_id, 'openrouter' FROM ai_user_keys;

-- A tabela antiga fica, vazia: o binário anterior só lê dela, e uma chave apagada no binário
-- novo não pode voltar a valer num rollback. Sem linha, ele usa o crédito. Ela sai numa
-- migração futura.
DELETE FROM ai_user_keys;

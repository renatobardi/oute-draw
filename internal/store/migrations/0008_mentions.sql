-- Menções em comentários e avisos (#150).
-- Preferências por pessoa: sem linha vale o padrão (tudo ligado).
CREATE TABLE notification_prefs (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    in_app  boolean NOT NULL DEFAULT true,
    email   boolean NOT NULL DEFAULT true
);

-- Uma linha por (comentário, pessoa): a chave primária é a idempotência. Editar o comentário
-- ou repetir o pedido não cria outra linha, então não repete o aviso nem o e-mail.
-- A linha também é a fila do e-mail: email_state diz em que ponto está o envio.
CREATE TABLE comment_mentions (
    comment_id       uuid NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    scene_id         uuid NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    -- Valem as preferências da pessoa no momento da menção.
    in_app           boolean NOT NULL,
    read_at          timestamptz,
    email_state      text NOT NULL CHECK (email_state IN ('none', 'pending', 'sending', 'sent', 'failed')),
    email_attempts   integer NOT NULL DEFAULT 0,
    email_next_at    timestamptz NOT NULL DEFAULT now(),
    email_claimed_at timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (comment_id, user_id)
);
CREATE INDEX comment_mentions_user_idx ON comment_mentions (user_id, created_at DESC);
CREATE INDEX comment_mentions_scene_idx ON comment_mentions (scene_id);
CREATE INDEX comment_mentions_mail_idx ON comment_mentions (email_next_at) WHERE email_state IN ('pending', 'sending');

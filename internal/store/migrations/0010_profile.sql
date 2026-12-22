-- Perfil da pessoa: apelido, dados de apresentação e avatar.
-- `name` continua sendo o nome que o app mostra (menções, presença, autor): com apelido, é o
-- apelido; sem ele, é `login_name`, o nome que o login manda. Assim nenhuma leitura muda.
ALTER TABLE users
    ADD COLUMN login_name     text NOT NULL DEFAULT '',
    ADD COLUMN alias          text NOT NULL DEFAULT '',
    ADD COLUMN title          text NOT NULL DEFAULT '',
    ADD COLUMN team           text NOT NULL DEFAULT '',
    ADD COLUMN bio            text NOT NULL DEFAULT '',
    ADD COLUMN timezone       text NOT NULL DEFAULT '',
    ADD COLUMN avatar_kind    text NOT NULL DEFAULT 'initials'
        CHECK (avatar_kind IN ('initials', 'generated', 'gravatar', 'github', 'upload')),
    ADD COLUMN avatar_color   text NOT NULL DEFAULT '',
    ADD COLUMN avatar_github  text NOT NULL DEFAULT '',
    ADD COLUMN avatar_version bigint NOT NULL DEFAULT 0;
UPDATE users SET login_name = name;

-- A imagem do avatar (Gravatar, GitHub ou enviada), sempre um PNG de 256 px que o servidor
-- repintou. Fica fora de `users` para a linha da pessoa continuar leve.
CREATE TABLE user_avatars (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    png        bytea NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Incorporação: o token só entrega a imagem do desenho, sem login. Fica fora de share_links
-- de propósito: uma imagem anterior a esta tabela não a lê, então voltar para ela fecha a rota
-- em vez de tratar o token como um link de leitura.
CREATE TABLE embed_tokens (
    id         uuid PRIMARY KEY,
    scene_id   uuid NOT NULL REFERENCES scenes (id) ON DELETE CASCADE,
    token      text NOT NULL UNIQUE,
    created_by uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX embed_tokens_scene_idx ON embed_tokens (scene_id);

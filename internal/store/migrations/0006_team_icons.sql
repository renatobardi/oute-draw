-- Ícones do time para os nós-ícone. Do SVG enviado só se guarda o PNG que o servidor pintou.
-- Uma imagem anterior a esta tabela sobe e não a lê: os desenhos continuam com as figuras, que
-- ficam nos arquivos deles, mas ela não conhece o nome do ícone, e reaplicar o código de um
-- desenho que o usa dá "Ícone desconhecido".
CREATE TABLE team_icons (
    id         uuid PRIMARY KEY,
    slug       text NOT NULL UNIQUE,
    name       text NOT NULL,
    hash       text NOT NULL,
    png        bytea NOT NULL,
    created_by uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

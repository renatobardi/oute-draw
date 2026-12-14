-- SVGs do time para os nós-ícone. O que se guarda já passou pela limpeza do servidor. Uma
-- imagem anterior a esta tabela não a lê, então voltar para ela só tira os ícones da biblioteca.
CREATE TABLE team_icons (
    id         uuid PRIMARY KEY,
    slug       text NOT NULL UNIQUE,
    name       text NOT NULL,
    svg        text NOT NULL,
    created_by uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

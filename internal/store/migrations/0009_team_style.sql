-- Estilo do time e presets de IA (#24): uma linha só para o workspace. Sem linha, vale o
-- "Oute padrão" e nenhum preset. O servidor valida o conteúdo antes de gravar.
CREATE TABLE team_style (
    singleton  boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    style      jsonb,
    presets    jsonb,
    updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

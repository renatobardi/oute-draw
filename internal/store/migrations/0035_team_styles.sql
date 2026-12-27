-- Vários estilos por workspace (#462, épico #413): o workspace deixa de ter um estilo só e passa a ter
-- uma lista, com nome e um deles padrão. O desenho guarda qual estilo usa (scenes.style_id; vazio = segue
-- o padrão do workspace, então nenhum desenho existente muda).
--
-- O estilo que o workspace tem salvo hoje (team_style.style) vira o padrão da lista, com o mesmo nome e o
-- mesmo conteúdo. team_style continua guardando os presets de IA e o estilo antigo: o binário anterior
-- segue lendo dali, e o novo mantém os dois em dia quando o padrão muda.
--
-- Excluir um estilo em uso: o desenho que o usava volta a seguir o padrão (ON DELETE SET NULL no
-- style_id). O padrão não se exclui (o servidor recusa com 409, e há sempre um padrão).
CREATE TABLE team_styles (
    id           uuid PRIMARY KEY,
    workspace_id uuid NOT NULL DEFAULT nullif(current_setting('app.workspace_id', true), '')::uuid
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    name         text NOT NULL,
    style        jsonb NOT NULL,
    is_default   boolean NOT NULL DEFAULT false,
    created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT team_styles_workspace_key UNIQUE (workspace_id, id)
);
-- Um padrão por workspace, e o nome não se repete dentro do workspace (sem diferenciar maiúscula).
CREATE UNIQUE INDEX team_styles_default_key ON team_styles (workspace_id) WHERE is_default;
CREATE UNIQUE INDEX team_styles_name_key ON team_styles (workspace_id, lower(name));

DO $$
DECLARE
    allowed constant text := $c$workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on')$c$;
BEGIN
    ALTER TABLE team_styles ENABLE ROW LEVEL SECURITY;
    ALTER TABLE team_styles FORCE ROW LEVEL SECURITY;
    EXECUTE format('CREATE POLICY workspace_isolation ON team_styles USING (%s) WITH CHECK (%s)', allowed, allowed);
END
$$;

-- O estilo salvo hoje vira o padrão. A linha que o servidor não lê (JSON sem nome) não vira estilo:
-- o servidor já usa o "Padrão do Draw" nesse caso, e a lista começa com ele na primeira leitura.
INSERT INTO team_styles (id, workspace_id, name, style, is_default, created_by, created_at, updated_at)
SELECT gen_random_uuid(), workspace_id,
       CASE WHEN style->>'name' = 'Oute padrão' THEN 'Padrão do Draw' ELSE style->>'name' END,
       CASE WHEN style->>'name' = 'Oute padrão' THEN jsonb_set(style, '{name}', '"Padrão do Draw"') ELSE style END,
       true, updated_by, updated_at, updated_at
  FROM team_style
 WHERE style IS NOT NULL AND coalesce(btrim(style->>'name'), '') <> '';

ALTER TABLE scenes ADD COLUMN style_id uuid;
ALTER TABLE scenes ADD CONSTRAINT scenes_style_fkey FOREIGN KEY (style_id, workspace_id)
    REFERENCES team_styles (id, workspace_id) ON DELETE SET NULL (style_id);
CREATE INDEX scenes_style_idx ON scenes (style_id) WHERE style_id IS NOT NULL;

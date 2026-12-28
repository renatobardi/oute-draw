-- Modelos do time (#460, épico #413): o workspace guarda desenhos como modelos próprios, ao lado dos
-- de fábrica. O modelo é uma cópia: elementos, estado da tela, o código do desenho (quando ele tem) e
-- as imagens que os elementos usam. Comentários, histórico e links de compartilhamento não vão junto.
--
-- Nada aqui aponta para um desenho, e nenhum desenho aponta para o modelo: apagar o modelo não mexe em
-- desenho que saiu dele, e apagar o desenho não mexe no modelo.
--
-- A etapa é uma da lista fechada do catálogo (web/src/models/types.ts, STAGES). Quem apaga é quem criou
-- ou o admin; isso o servidor confere (created_by), o banco só isola por workspace.
CREATE TABLE team_templates (
    id           uuid PRIMARY KEY,
    workspace_id uuid NOT NULL DEFAULT nullif(current_setting('app.workspace_id', true), '')::uuid
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    name         text NOT NULL,
    stage        text NOT NULL,
    phrase       text NOT NULL DEFAULT '',
    code         text,
    elements     jsonb NOT NULL,
    app_state    jsonb NOT NULL DEFAULT '{}',
    slide_order  jsonb NOT NULL DEFAULT '[]',
    created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT team_templates_workspace_key UNIQUE (workspace_id, id),
    CONSTRAINT team_templates_stage_check CHECK (stage IN ('descobrir', 'requisitos', 'planejar', 'desenhar',
        'decidir-proteger', 'construir', 'testar', 'entregar', 'operar-encerrar', 'ia-dados'))
);
-- O nome não se repete dentro do workspace (sem diferenciar maiúscula).
CREATE UNIQUE INDEX team_templates_name_key ON team_templates (workspace_id, lower(name));

CREATE TABLE team_template_files (
    workspace_id uuid NOT NULL DEFAULT nullif(current_setting('app.workspace_id', true), '')::uuid
                 REFERENCES workspaces (id) ON DELETE CASCADE,
    template_id  uuid NOT NULL,
    file_id      text NOT NULL,
    mime_type    text NOT NULL,
    data         bytea NOT NULL,
    PRIMARY KEY (template_id, file_id),
    -- A imagem é do workspace do modelo: a chave carrega o workspace (0028).
    CONSTRAINT team_template_files_template_fkey FOREIGN KEY (workspace_id, template_id)
        REFERENCES team_templates (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX team_template_files_workspace_idx ON team_template_files (workspace_id);

DO $$
DECLARE
    t text;
    allowed constant text := $c$workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on')$c$;
BEGIN
    FOREACH t IN ARRAY ARRAY['team_templates', 'team_template_files'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY workspace_isolation ON %I USING (%s) WITH CHECK (%s)', t, allowed, allowed);
    END LOOP;
END
$$;

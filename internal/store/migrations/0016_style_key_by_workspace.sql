-- Multi-tenant (#280, épico #273), passo 2: a linha de estilo deixa de ser uma só no banco.
-- A chave primária passa a ser o workspace, pelo índice que a 0015 criou, e a coluna
-- `singleton` sai. O binário anterior (o da 0015) já grava pelo workspace e não cita
-- `singleton`. A partir daqui cada workspace tem o próprio estilo e os próprios presets.
ALTER TABLE team_style DROP CONSTRAINT team_style_pkey;
ALTER TABLE team_style DROP COLUMN singleton;
ALTER TABLE team_style ADD CONSTRAINT team_style_pkey PRIMARY KEY USING INDEX team_style_workspace_key;

-- Multi-tenant (#280, épico #273): ícones e estilo do time passam a ser de cada workspace.
--
-- Ícones: o nome curto era único no banco inteiro; passa a ser único dentro do workspace.
-- O binário anterior só depende de o banco recusar o nome repetido, e continua recusando.
ALTER TABLE team_icons DROP CONSTRAINT team_icons_slug_key;
ALTER TABLE team_icons ADD CONSTRAINT team_icons_workspace_slug_key UNIQUE (workspace_id, slug);

-- Estilo e presets: havia uma linha só, com a chave primária em `singleton`. Este passo só
-- acrescenta a unicidade por workspace, que é por onde o binário novo grava. A chave antiga
-- fica, porque o binário anterior grava por ela; enquanto ela existir, só o primeiro
-- workspace tem estilo. Ela sai na migração seguinte, depois de este binário estar no ar.
CREATE UNIQUE INDEX team_style_workspace_key ON team_style (workspace_id);

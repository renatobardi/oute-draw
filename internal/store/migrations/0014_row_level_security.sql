-- Multi-tenant (#275, épico #273): o banco passa a impor o workspace. Em cada tabela de
-- dado de cliente, uma instrução só vê e só grava linhas do workspace que a transação
-- declarou em app.workspace_id (store.In). Quem não declarou não vê linha nenhuma, e um
-- valor que não é um uuid é erro. Assim, uma query que esqueça o workspace devolve nada em
-- vez de devolver o dado de outro cliente.
--
-- FORCE é obrigatório: o papel do app é dono das tabelas, e sem FORCE o dono ignora a
-- política. As conferências de chave estrangeira e as cascatas não passam pela política.
--
-- app.cross_workspace = 'on' abre a política para a transação que o declarar. É a porta
-- dos poucos caminhos que, por definição, cruzam workspaces (as migrações; achar o
-- workspace de um token). O store só a abre em funções com esse fim, listadas no teste.
DO $$
DECLARE
    t        text;
    declared constant text := $c$nullif(current_setting('app.workspace_id', true), '')::uuid$c$;
    -- Cada leitura da configuração vai dentro de um SELECT: o Postgres a resolve uma vez
    -- por instrução, em vez de uma vez por linha, e pode usar o índice de workspace_id.
    allowed  constant text := $c$workspace_id = (SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)
        OR (SELECT coalesce(current_setting('app.cross_workspace', true), '') = 'on')$c$;
BEGIN
    FOREACH t IN ARRAY ARRAY['collections', 'scenes', 'scene_files', 'scene_versions', 'scene_doc_updates',
        'share_links', 'revoked_links', 'embed_tokens', 'comments', 'comment_mentions', 'team_icons',
        'team_style', 'api_tokens', 'api_calls']
    LOOP
        -- O padrão deixa de ser o primeiro workspace (0013) e passa a ser o declarado: o que
        -- o app grava nasce no workspace em que ele está, sem a instrução precisar dizer.
        EXECUTE format('ALTER TABLE %I ALTER COLUMN workspace_id SET DEFAULT %s', t, declared);
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY workspace_isolation ON %I USING (%s) WITH CHECK (%s)', t, allowed, allowed);
    END LOOP;
END
$$;

-- Multi-tenant, passo 3 de 3 (#274) e integridade entre workspaces (#275), épico #273.
--
-- 1. workspace_id passa a ser NOT NULL nas treze tabelas da 0012 em que ainda era anulável
--    (team_style já o tem na chave primária).
-- 2. Uma linha que aponta para um desenho, uma coleção, um comentário ou um token passa a
--    apontar também para o workspace dele: (coluna, workspace_id) → (id, workspace_id). A
--    conferência de chave estrangeira não passa pela política da 0014, então antes o banco
--    aceitava uma linha de um workspace apontando para algo de outro.
-- 3. users.role deixa de ser usada pelo app: o papel é da associação. A coluna fica, com um
--    padrão, porque o binário anterior ainda a lê e grava. O gatilho que a copiava para
--    memberships sai: ele mudaria associações numa volta atrás. A coluna sai numa migração
--    futura, quando este binário já for o anterior.
--
-- O binário anterior sempre grava workspace_id (o padrão da coluna é o workspace declarado, e
-- a política recusa a linha sem ele) e nunca cita estas restrições pelo nome.
--
-- Todas as travas são pedidas de uma vez, na ordem em que o app escreve, e por no máximo 5
-- segundos: se o banco estiver ocupado, a migração falha sem mudar nada, em vez de segurar a
-- fila de todos, e roda de novo na próxima subida do app.
SET LOCAL lock_timeout = '5s';
LOCK TABLE scenes, collections, scene_versions, scene_files, scene_doc_updates, share_links, revoked_links,
    embed_tokens, comments, comment_mentions, team_icons, api_tokens, api_calls, users IN ACCESS EXCLUSIVE MODE;

-- Uma linha sem workspace, ou que aponta para outro workspace, não tem conserto automático:
-- só quem conhece o dado sabe de quem ela é. A migração para aqui, diz onde estão, e nada muda.
-- O que fazer: docs/deploy.md, seção 23.
DO $$
DECLARE
    r        record;
    n        bigint;
    problems text[] := '{}';
BEGIN
    -- ON DELETE SET NULL (coluna), usado abaixo, existe a partir do Postgres 15.
    IF current_setting('server_version_num')::int < 150000 THEN
        RAISE EXCEPTION '0028 precisa do Postgres 15 ou mais novo; este é o %', current_setting('server_version');
    END IF;
    FOR r IN SELECT unnest(ARRAY['collections', 'scenes', 'scene_files', 'scene_versions', 'scene_doc_updates',
        'share_links', 'revoked_links', 'embed_tokens', 'comments', 'comment_mentions', 'team_icons',
        'api_tokens', 'api_calls']) AS child
    LOOP
        EXECUTE format('SELECT count(*) FROM %I WHERE workspace_id IS NULL', r.child) INTO n;
        IF n > 0 THEN
            problems := problems || format('%s: %s sem workspace', r.child, n);
        END IF;
    END LOOP;
    FOR r IN SELECT * FROM (VALUES
        ('scenes', 'collection_id', 'collections'), ('scene_files', 'scene_id', 'scenes'),
        ('scene_versions', 'scene_id', 'scenes'), ('scene_doc_updates', 'scene_id', 'scenes'),
        ('share_links', 'scene_id', 'scenes'), ('revoked_links', 'scene_id', 'scenes'),
        ('embed_tokens', 'scene_id', 'scenes'), ('comments', 'scene_id', 'scenes'),
        ('comments', 'thread_id', 'comments'), ('comment_mentions', 'comment_id', 'comments'),
        ('comment_mentions', 'scene_id', 'scenes'), ('api_calls', 'token_id', 'api_tokens')) v (child, col, target)
    LOOP
        EXECUTE format('SELECT count(*) FROM %I c JOIN %I t ON t.id = c.%I WHERE c.workspace_id <> t.workspace_id',
            r.child, r.target, r.col) INTO n;
        IF n > 0 THEN
            problems := problems || format('%s.%s: %s de outro workspace', r.child, r.col, n);
        END IF;
    END LOOP;
    IF problems <> '{}' THEN
        RAISE EXCEPTION '0028: há linhas sem dono certo, e a migração não escolhe por ninguém; nada mudou. Veja docs/deploy.md, seção 23. Linhas: %',
            array_to_string(problems, '; ');
    END IF;
END
$$;

ALTER TABLE collections       ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE scenes            ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE scene_files       ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE scene_versions    ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE scene_doc_updates ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE share_links       ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE revoked_links     ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE embed_tokens      ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE comments          ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE comment_mentions  ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE team_icons        ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE api_tokens        ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE api_calls         ALTER COLUMN workspace_id SET NOT NULL;

-- O alvo da chave composta. O índice começa por workspace_id e toma o lugar do índice simples
-- da 0012: serve também à listagem e à cascata do workspace, sem um índice a mais por escrita.
ALTER TABLE collections ADD CONSTRAINT collections_workspace_key UNIQUE (workspace_id, id);
ALTER TABLE scenes      ADD CONSTRAINT scenes_workspace_key      UNIQUE (workspace_id, id);
ALTER TABLE comments    ADD CONSTRAINT comments_workspace_key    UNIQUE (workspace_id, id);
ALTER TABLE api_tokens  ADD CONSTRAINT api_tokens_workspace_key  UNIQUE (workspace_id, id);
DROP INDEX collections_workspace_idx, scenes_workspace_idx, comments_workspace_idx, api_tokens_workspace_idx;

-- O que acontece ao apagar o alvo é o que já era. Ao apagar uma coleção, só collection_id fica
-- nulo: o desenho continua no workspace dele.
ALTER TABLE scenes DROP CONSTRAINT scenes_collection_id_fkey,
    ADD CONSTRAINT scenes_collection_fkey FOREIGN KEY (collection_id, workspace_id)
        REFERENCES collections (id, workspace_id) ON DELETE SET NULL (collection_id);
ALTER TABLE scene_files DROP CONSTRAINT scene_files_scene_id_fkey,
    ADD CONSTRAINT scene_files_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE scene_versions DROP CONSTRAINT scene_versions_scene_id_fkey,
    ADD CONSTRAINT scene_versions_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE scene_doc_updates DROP CONSTRAINT scene_doc_updates_scene_id_fkey,
    ADD CONSTRAINT scene_doc_updates_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE share_links DROP CONSTRAINT share_links_scene_id_fkey,
    ADD CONSTRAINT share_links_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE revoked_links DROP CONSTRAINT revoked_links_scene_id_fkey,
    ADD CONSTRAINT revoked_links_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE embed_tokens DROP CONSTRAINT embed_tokens_scene_id_fkey,
    ADD CONSTRAINT embed_tokens_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE comments DROP CONSTRAINT comments_scene_id_fkey, DROP CONSTRAINT comments_thread_id_fkey,
    ADD CONSTRAINT comments_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE,
    ADD CONSTRAINT comments_thread_fkey FOREIGN KEY (thread_id, workspace_id)
        REFERENCES comments (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE comment_mentions DROP CONSTRAINT comment_mentions_comment_id_fkey, DROP CONSTRAINT comment_mentions_scene_id_fkey,
    ADD CONSTRAINT comment_mentions_comment_fkey FOREIGN KEY (comment_id, workspace_id)
        REFERENCES comments (id, workspace_id) ON DELETE CASCADE,
    ADD CONSTRAINT comment_mentions_scene_fkey FOREIGN KEY (scene_id, workspace_id)
        REFERENCES scenes (id, workspace_id) ON DELETE CASCADE;
ALTER TABLE api_calls DROP CONSTRAINT api_calls_token_id_fkey,
    ADD CONSTRAINT api_calls_token_fkey FOREIGN KEY (token_id, workspace_id)
        REFERENCES api_tokens (id, workspace_id) ON DELETE CASCADE;

-- O menor papel: se algum binário anterior o lesse, daria menos, e não mais.
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'viewer';
DROP TRIGGER users_mirror_membership_role ON users;
DROP FUNCTION users_mirror_membership();

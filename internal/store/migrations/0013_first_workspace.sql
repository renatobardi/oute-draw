-- Multi-tenant, passo 2 de 3 (#274, épico #273): tudo o que existe passa a ser do primeiro
-- workspace. Nenhuma query do app muda ainda. Para o binário anterior e o atual seguirem
-- gravando sem citar workspace, cada workspace_id ganha como padrão o primeiro workspace, e
-- um gatilho copia users.role para memberships. O padrão e o gatilho são da transição: saem
-- quando o store passar a dizer o workspace (#275) e o papel vier de memberships (#276).
DO $$
DECLARE
    ws    uuid := gen_random_uuid();
    owner uuid;
    t     text;
BEGIN
    -- O nome e o slug são um ponto de partida; quem administra o workspace troca depois.
    INSERT INTO workspaces (id, slug, name) VALUES (ws, 'oute', 'Oute');

    FOREACH t IN ARRAY ARRAY['collections', 'scenes', 'scene_files', 'scene_versions', 'scene_doc_updates',
        'share_links', 'revoked_links', 'embed_tokens', 'comments', 'comment_mentions', 'team_icons',
        'team_style', 'api_tokens', 'api_calls']
    LOOP
        EXECUTE format('UPDATE %I SET workspace_id = %L WHERE workspace_id IS NULL', t, ws);
        EXECUTE format('ALTER TABLE %I ALTER COLUMN workspace_id SET DEFAULT %L', t, ws);
    END LOOP;

    -- Cada pessoa entra com o papel que tinha. O dono é o admin mais antigo; sem admin, a
    -- pessoa mais antiga. Sem ninguém (instalação nova), o workspace nasce sem dono.
    INSERT INTO memberships (workspace_id, user_id, role, created_at)
        SELECT ws, id, role, created_at FROM users;
    SELECT id INTO owner FROM users ORDER BY (role = 'admin') DESC, created_at, id LIMIT 1;
    UPDATE memberships SET role = 'owner' WHERE workspace_id = ws AND user_id = owner;
    UPDATE workspaces SET created_by = owner WHERE id = ws;

    -- Até a #276 o app lê e muda o papel em users.role. O gatilho mantém memberships igual:
    -- quem entra pela primeira vez ganha a associação, e uma troca de papel é copiada. O
    -- dono continua dono enquanto for admin; se deixar de ser, vale o papel novo. Um admin
    -- que chega a um workspace sem dono (instalação nova, ou dono rebaixado) vira o dono.
    EXECUTE format($f$
        CREATE OR REPLACE FUNCTION users_mirror_membership() RETURNS trigger LANGUAGE plpgsql AS $body$
        DECLARE
            ws     constant uuid := %L;
            wanted text := NEW.role;
        BEGIN
            IF wanted = 'admin' AND NOT EXISTS (
                SELECT 1 FROM memberships WHERE workspace_id = ws AND role = 'owner' AND user_id <> NEW.id) THEN
                wanted := 'owner';
            END IF;
            INSERT INTO memberships (workspace_id, user_id, role) VALUES (ws, NEW.id, wanted)
            ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role;
            RETURN NEW;
        END
        $body$
    $f$, ws);
END
$$;

-- Só quando o papel muda de fato: o app regrava users.role a cada login de um admin
-- configurado, e isso não pode custar uma escrita em memberships nem mexer no dono.
CREATE TRIGGER users_mirror_membership_new AFTER INSERT ON users
    FOR EACH ROW EXECUTE FUNCTION users_mirror_membership();
CREATE TRIGGER users_mirror_membership_role AFTER UPDATE OF role ON users
    FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role) EXECUTE FUNCTION users_mirror_membership();

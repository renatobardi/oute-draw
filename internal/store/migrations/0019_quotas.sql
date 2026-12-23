-- Multi-tenant (#282, épico #273): cotas por workspace. O que um workspace pode guardar vem
-- do plano dele; o uso é contado no próprio banco, por gatilho, na mesma transação da
-- escrita. Assim a cota vale em toda porta de escrita (membro, convidado com link de
-- edição, API de agentes) sem cada uma precisar lembrar, e duas escritas ao mesmo tempo
-- não passam juntas do limite: cada uma trava a linha de uso do workspace antes de conferir.
--
-- Limite NULL quer dizer "sem limite". Os workspaces que já existem ficam no plano
-- `internal`, sem limite nenhum: nada do que está em produção passa a ser recusado. Um
-- workspace novo nasce no plano `free`.
CREATE TABLE plans (
    name                 text PRIMARY KEY,
    max_members          integer, -- membros mais convites esperando
    max_scenes           integer, -- desenhos, contando os da lixeira
    max_collections      integer,
    max_file_bytes       bigint,  -- arquivos do workspace inteiro
    max_scene_file_bytes bigint,  -- arquivos de um desenho
    max_named_versions   integer, -- versões com nome, por desenho
    max_links            integer, -- links de compartilhamento, por desenho
    max_embeds           integer  -- tokens de incorporação, por desenho
);
INSERT INTO plans (name) VALUES ('internal');
INSERT INTO plans VALUES ('free', 10, 200, 50, 500 * 1024 * 1024, 100 * 1024 * 1024, 50, 20, 10);

UPDATE workspaces SET plan = 'internal';
ALTER TABLE workspaces ADD CONSTRAINT workspaces_plan_fkey FOREIGN KEY (plan) REFERENCES plans (name);

-- O uso de cada workspace. Não está sob a política por workspace: os gatilhos a atualizam
-- também em escritas que não declaram workspace (memberships, cascatas), e quem a lê é o
-- app, dizendo de qual workspace.
CREATE TABLE workspace_usage (
    workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
    members      integer NOT NULL DEFAULT 0,
    invites      integer NOT NULL DEFAULT 0,
    scenes       integer NOT NULL DEFAULT 0,
    collections  integer NOT NULL DEFAULT 0,
    file_bytes   bigint  NOT NULL DEFAULT 0
);
INSERT INTO workspace_usage (workspace_id, members, invites, scenes, collections, file_bytes)
    SELECT w.id,
        (SELECT count(*) FROM memberships m WHERE m.workspace_id = w.id),
        (SELECT count(*) FROM invites i WHERE i.workspace_id = w.id),
        (SELECT count(*) FROM scenes s WHERE s.workspace_id = w.id),
        (SELECT count(*) FROM collections c WHERE c.workspace_id = w.id),
        (SELECT coalesce(sum(octet_length(f.data)), 0) FROM scene_files f WHERE f.workspace_id = w.id)
    FROM workspaces w;

CREATE OR REPLACE FUNCTION workspace_usage_start() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO workspace_usage (workspace_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
    RETURN NEW;
END
$$;
CREATE TRIGGER workspace_usage_start AFTER INSERT ON workspaces
    FOR EACH ROW EXECUTE FUNCTION workspace_usage_start();

-- Recusa com um código próprio, que o app lê: a mensagem é o nome da cota.
CREATE OR REPLACE FUNCTION quota_exceeded(quota text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '%', quota USING ERRCODE = 'DQ001';
END
$$;

-- Conta linhas: argumento 0 é a coluna de workspace_usage; argumento 1, a coluna de plans
-- com o limite ('' = não há). Depois da linha entrar ou sair, para contar só o que de fato
-- entrou (um INSERT … ON CONFLICT DO NOTHING que não insere não chega aqui).
CREATE OR REPLACE FUNCTION workspace_count() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    ws      uuid;
    delta   integer := 1;
    used    bigint;
    allowed bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN
        ws := OLD.workspace_id;
        delta := -1;
    ELSE
        ws := NEW.workspace_id;
    END IF;
    IF ws IS NULL THEN
        RETURN NULL;
    END IF;
    EXECUTE format('UPDATE workspace_usage SET %1$I = %1$I + $1 WHERE workspace_id = $2 RETURNING %1$I', TG_ARGV[0])
        INTO used USING delta, ws;
    IF delta > 0 AND TG_ARGV[1] <> '' THEN
        IF TG_ARGV[1] = 'max_members' THEN
            SELECT members + invites INTO used FROM workspace_usage WHERE workspace_id = ws;
        END IF;
        EXECUTE format('SELECT p.%I FROM plans p JOIN workspaces w ON w.plan = p.name WHERE w.id = $1', TG_ARGV[1])
            INTO allowed USING ws;
        IF allowed IS NOT NULL AND used > allowed THEN
            PERFORM quota_exceeded(TG_ARGV[0]);
        END IF;
    END IF;
    RETURN NULL;
END
$$;
CREATE TRIGGER count_members AFTER INSERT OR DELETE ON memberships
    FOR EACH ROW EXECUTE FUNCTION workspace_count('members', 'max_members');
CREATE TRIGGER count_invites AFTER INSERT OR DELETE ON invites
    FOR EACH ROW EXECUTE FUNCTION workspace_count('invites', 'max_members');
CREATE TRIGGER count_scenes AFTER INSERT OR DELETE ON scenes
    FOR EACH ROW EXECUTE FUNCTION workspace_count('scenes', 'max_scenes');
CREATE TRIGGER count_collections AFTER INSERT OR DELETE ON collections
    FOR EACH ROW EXECUTE FUNCTION workspace_count('collections', 'max_collections');

-- Bytes de arquivo: do workspace inteiro e, por soma, do desenho.
CREATE OR REPLACE FUNCTION workspace_file_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    used     bigint;
    in_scene bigint;
    p        plans;
BEGIN
    IF TG_OP = 'DELETE' THEN
        UPDATE workspace_usage SET file_bytes = file_bytes - octet_length(OLD.data) WHERE workspace_id = OLD.workspace_id;
        RETURN NULL;
    END IF;
    IF NEW.workspace_id IS NULL THEN
        RETURN NULL;
    END IF;
    -- Este UPDATE trava a linha de uso: dois envios do mesmo workspace conferem um de cada vez.
    UPDATE workspace_usage SET file_bytes = file_bytes + octet_length(NEW.data) WHERE workspace_id = NEW.workspace_id
        RETURNING file_bytes INTO used;
    SELECT pl.* INTO p FROM plans pl JOIN workspaces w ON w.plan = pl.name WHERE w.id = NEW.workspace_id;
    IF p.max_file_bytes IS NOT NULL AND used > p.max_file_bytes THEN
        PERFORM quota_exceeded('file_bytes');
    END IF;
    IF p.max_scene_file_bytes IS NOT NULL THEN
        SELECT coalesce(sum(octet_length(data)), 0) INTO in_scene FROM scene_files WHERE scene_id = NEW.scene_id;
        IF in_scene > p.max_scene_file_bytes THEN
            PERFORM quota_exceeded('scene_file_bytes');
        END IF;
    END IF;
    RETURN NULL;
END
$$;
CREATE TRIGGER count_file_bytes AFTER INSERT OR DELETE ON scene_files
    FOR EACH ROW EXECUTE FUNCTION workspace_file_bytes();

-- Limites por desenho: argumento 0 é a coluna de plans; argumento 1, o nome da cota.
CREATE OR REPLACE FUNCTION scene_count_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    allowed bigint;
    have    bigint;
BEGIN
    IF NEW.workspace_id IS NULL THEN
        RETURN NULL;
    END IF;
    -- Só as versões com nome contam; as automáticas o app já limita. (Em IFs separados:
    -- `auto` só existe em scene_versions, e a condição inteira seria avaliada nas outras.)
    IF TG_TABLE_NAME = 'scene_versions' THEN
        IF NEW.auto THEN
            RETURN NULL;
        END IF;
    END IF;
    EXECUTE format('SELECT p.%I FROM plans p JOIN workspaces w ON w.plan = p.name WHERE w.id = $1', TG_ARGV[0])
        INTO allowed USING NEW.workspace_id;
    IF allowed IS NULL THEN
        RETURN NULL;
    END IF;
    -- A trava da linha de uso faz as escritas do mesmo workspace conferirem uma de cada vez.
    PERFORM 1 FROM workspace_usage WHERE workspace_id = NEW.workspace_id FOR UPDATE;
    IF TG_TABLE_NAME = 'scene_versions' THEN
        SELECT count(*) INTO have FROM scene_versions WHERE scene_id = NEW.scene_id AND NOT auto;
    ELSE
        EXECUTE format('SELECT count(*) FROM %I WHERE scene_id = $1', TG_TABLE_NAME) INTO have USING NEW.scene_id;
    END IF;
    IF have > allowed THEN
        PERFORM quota_exceeded(TG_ARGV[1]);
    END IF;
    RETURN NULL;
END
$$;
CREATE TRIGGER limit_named_versions AFTER INSERT ON scene_versions
    FOR EACH ROW EXECUTE FUNCTION scene_count_limit('max_named_versions', 'named_versions');
CREATE TRIGGER limit_links AFTER INSERT ON share_links
    FOR EACH ROW EXECUTE FUNCTION scene_count_limit('max_links', 'links');
CREATE TRIGGER limit_embeds AFTER INSERT ON embed_tokens
    FOR EACH ROW EXECUTE FUNCTION scene_count_limit('max_embeds', 'embeds');

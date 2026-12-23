-- Convidado marcado por coluna (#288, épico #286): quem escreveu o comentário, ou deixou a
-- versão, entrou por um link. NULL é "não se sabe". Só expande: o binário anterior não cita a
-- coluna, e os gatilhos a preenchem no que ele gravar (na troca, ou numa volta atrás).

-- Comentário: na hora de gravar, sem autor é convidado. Depois não dá para dizer, porque a
-- conta excluída também deixa o comentário sem autor: por isso a coluna, e só no INSERT.
ALTER TABLE comments ADD COLUMN guest boolean;
UPDATE comments SET guest = author_id IS NULL
    -- 'Pessoa removida' sem autor é a conta excluída (store.GoneName), ou alguém que usou esse nome.
    WHERE author_id IS NOT NULL OR author_name <> 'Pessoa removida';
CREATE OR REPLACE FUNCTION comment_guest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.guest := NEW.author_id IS NULL;
    RETURN NEW;
END
$$;
CREATE TRIGGER comment_guest BEFORE INSERT ON comments FOR EACH ROW EXECUTE FUNCTION comment_guest();

-- Versão: a que tem nome só um membro salva. No ponto automático, a marca que o servidor põe
-- no nome do convidado (#315) diz que é um, a não ser que um membro se chame assim. Sem a
-- marca não se sabe: antes da #315 o convidado não a tinha.
ALTER TABLE scene_versions ADD COLUMN guest boolean;
CREATE OR REPLACE FUNCTION version_guest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.guest IS NULL THEN
        IF NOT NEW.auto THEN
            NEW.guest := false;
        ELSIF NEW.author_name LIKE '% (convidado)' AND NOT EXISTS (SELECT 1 FROM users WHERE name = NEW.author_name) THEN
            NEW.guest := true;
        END IF;
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER version_guest BEFORE INSERT ON scene_versions FOR EACH ROW EXECUTE FUNCTION version_guest();
UPDATE scene_versions SET guest = auto
    WHERE NOT auto OR (author_name LIKE '% (convidado)' AND NOT EXISTS (SELECT 1 FROM users WHERE name = author_name));

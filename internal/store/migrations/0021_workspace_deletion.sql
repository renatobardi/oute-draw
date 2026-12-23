-- Multi-tenant (#284, épico #273): apagar um workspace tem prazo de arrependimento. O dono
-- pede, o workspace fica `deleting` (para todos, é como se não existisse) e guarda quando
-- foi pedido; passado o prazo, um job o apaga de vez, com tudo o que é dele, em cascata.
ALTER TABLE workspaces ADD COLUMN deleting_at timestamptz;
ALTER TABLE workspaces ADD CONSTRAINT workspaces_deleting_at_check CHECK ((status = 'deleting') = (deleting_at IS NOT NULL));

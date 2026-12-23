-- Imagens que nenhum elemento usa (#282, épico #273): desde quando o arquivo está sem uso.
-- Quem marca e apaga é a tarefa diária (store.PruneFiles); salvar um elemento que usa o
-- arquivo desfaz a marca. NULL: em uso, ou ainda não visto sem uso.
-- O binário anterior ignora a coluna, e não apaga nada.
ALTER TABLE scene_files ADD COLUMN unused_since timestamptz;

-- Origem do comentário (#368, épico #365): o que foi escrito pela porta dos agentes (um token
-- de API, ou a revisão automática) fica marcado. Com a coluna guest (0030), quem lê um
-- comentário por código sabe se veio de um membro, de um convidado ou de um agente. Só
-- expande: o binário anterior não cita a coluna, e o que ele gravar fica como "não é de agente".
ALTER TABLE comments ADD COLUMN agent boolean NOT NULL DEFAULT false;

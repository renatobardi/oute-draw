-- Multi-tenant (#277, épico #273): criar uma pessoa deixa de fazê-la membro do primeiro
-- workspace no banco. Quem decide isso passou a ser o app (store.EnsureMember, só com o
-- cadastro fechado), desde o binário anterior a esta migração. Com o cadastro aberto, uma
-- conta que só fez login não é membro de nada.
--
-- O gatilho que copia a troca de users.role para memberships (users_mirror_membership_role)
-- fica: o app ainda grava o papel nos dois lugares no primeiro workspace (#274, passo 3).
DROP TRIGGER users_mirror_membership_new ON users;

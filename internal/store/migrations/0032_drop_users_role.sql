-- O papel é da associação (memberships.role). Esta coluna deixou de ser lida e gravada na 0028, que a manteve
-- com um padrão só para o binário de antes dela, que ainda a citava. O binário anterior a esta migração já não a
-- cita: a volta atrás de uma versão continua funcionando.
ALTER TABLE users DROP COLUMN role;

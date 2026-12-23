-- Multi-tenant (#281, épico #273): quem administra um workspace pode desligar a IA nele.
-- Ligada por padrão, como era. O binário anterior não lê a coluna.
ALTER TABLE workspaces ADD COLUMN ai_enabled boolean NOT NULL DEFAULT true;

-- Teto de gasto diário da chave da casa (#295): soma o que todos os workspaces gastaram no dia.
--
-- house_cost_micro é quanto a chamada custou à casa quando passou do que foi cobrado do crédito
-- (a cobrança para no teto reservado). NULL: o mesmo que foi cobrado. O binário anterior não
-- conhece a coluna e grava NULL.
ALTER TABLE workspace_ai_entries ADD COLUMN house_cost_micro bigint CHECK (house_cost_micro > 0);
-- O dia é somado a cada reserva, sem o workspace na frente.
CREATE INDEX workspace_ai_entries_day_idx ON workspace_ai_entries (created_at) WHERE kind = 'debit';

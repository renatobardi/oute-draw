package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// ErrNoCredit is returned when a workspace has no balance left to start a call.
var ErrNoCredit = errors.New("no AI credit")

// ErrDailyLimit is returned when a call could take what the house pays today over its limit.
var ErrDailyLimit = errors.New("daily AI limit reached")

// AIDebit is one charge to a workspace's credit, as the provider reported it.
type AIDebit struct {
	// UserID is who asked; the workspace that pays is the one of the context.
	UserID           string
	ResponseID       string
	Model            string
	InputTokens      int64
	OutputTokens     int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	// CostMicro is what the call cost, in micro-dollars, always above zero.
	CostMicro int64
	// HouseCostMicro is what the house paid for it, never less than CostMicro: a call that
	// costs more than its hold is charged the hold.
	HouseCostMicro int64
}

// thisWorkspace is the workspace the transaction declared (scope.go). The policy of the
// tables already limits every statement to it; a balance is money, so it is named too.
const thisWorkspace = `(SELECT nullif(current_setting('app.workspace_id', true), '')::uuid)`

// GrantAICredit gives amount to the workspace once, unless it was created by an account
// that had used up its credits (workspaces.ai_grant). It reports whether it did: a second
// call, even a concurrent one, changes nothing.
func (s *Store) GrantAICredit(ctx context.Context, amount int64) (bool, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `INSERT INTO workspace_ai_entries (id, kind, amount_micro)
		SELECT $1, 'grant', $2 FROM workspaces WHERE id = `+thisWorkspace+` AND ai_grant ON CONFLICT DO NOTHING`, NewID(), amount)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_ai_balances (balance_micro) VALUES ($1)
		ON CONFLICT (workspace_id) DO UPDATE SET balance_micro = workspace_ai_balances.balance_micro + EXCLUDED.balance_micro`,
		amount); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// AICreditBalance returns the balance in micro-dollars; no row means no credit yet.
func (s *Store) AICreditBalance(ctx context.Context) (int64, error) {
	var b int64
	err := s.db.QueryRow(ctx, `SELECT balance_micro FROM workspace_ai_balances WHERE workspace_id = `+thisWorkspace).Scan(&b)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	return b, err
}

// AICreditGranted returns what the workspace received once, in micro-dollars; 0 before the grant.
// It is read from the ledger: the amount of the grant changed over time.
func (s *Store) AICreditGranted(ctx context.Context) (int64, error) {
	var a int64
	err := s.db.QueryRow(ctx, `SELECT amount_micro FROM workspace_ai_entries WHERE kind = 'grant' AND workspace_id = `+thisWorkspace).Scan(&a)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	return a, err
}

// ReserveAICredit starts a call: it holds hold micro-dollars, the most the call may
// cost, and refuses with ErrNoCredit unless the balance minus the holds of the calls
// already running covers it, so the balance never goes below zero: a call is charged its
// hold at most. The row lock makes two calls at once count each other.
//
// daily, when not zero, is the most the house pays in one day (UTC) for every workspace
// together: the call is refused with ErrDailyLimit when today's debits, the calls running
// now and this hold would pass it.
func (s *Store) ReserveAICredit(ctx context.Context, hold, daily int64, ttl time.Duration) (string, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if daily > 0 {
		// One reservation at a time in the whole database, so that two workspaces asking at
		// once count each other. Always before the row of the balance, which a settlement
		// holds without ever waiting for this.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw: ai daily limit'))`); err != nil {
			return "", err
		}
	}
	var balance int64
	err = tx.QueryRow(ctx, `SELECT balance_micro FROM workspace_ai_balances WHERE workspace_id = `+thisWorkspace+` FOR UPDATE`).Scan(&balance)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoCredit
	}
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM workspace_ai_holds WHERE expires_at <= now() AND workspace_id = `+thisWorkspace); err != nil {
		return "", err
	}
	var held int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(sum(amount_micro), 0) FROM workspace_ai_holds WHERE workspace_id = `+thisWorkspace).Scan(&held); err != nil {
		return "", err
	}
	if balance-held < hold {
		return "", ErrNoCredit
	}
	if daily > 0 {
		spent, err := houseToday(ctx, tx)
		if err != nil {
			return "", err
		}
		if spent+hold > daily {
			return "", ErrDailyLimit
		}
	}
	id := NewID()
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_ai_holds (id, amount_micro, expires_at)
		VALUES ($1, $2, now() + make_interval(secs => $3))`, id, hold, ttl.Seconds()); err != nil {
		return "", err
	}
	return id, tx.Commit(ctx)
}

// houseToday is what the house key paid since midnight UTC plus what the calls running now
// may still cost, in every workspace. It opens the other workspaces for this one statement:
// a debit and the end of its hold are one transaction, so one statement sees one or the other.
func houseToday(ctx context.Context, tx pgx.Tx) (int64, error) {
	if _, err := tx.Exec(ctx, crossWorkspaces); err != nil {
		return 0, err
	}
	var n int64
	if err := tx.QueryRow(ctx, `SELECT
		(SELECT COALESCE(sum(COALESCE(house_cost_micro, -amount_micro)), 0) FROM workspace_ai_entries
			WHERE kind = 'debit' AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
		+ (SELECT COALESCE(sum(amount_micro), 0) FROM workspace_ai_holds WHERE expires_at > now())`).Scan(&n); err != nil {
		return 0, err
	}
	_, err := tx.Exec(ctx, `SELECT set_config('app.cross_workspace', '', true)`)
	return n, err
}

// ReleaseAICredit drops a hold whose call did not end in a charge.
func (s *Store) ReleaseAICredit(ctx context.Context, holdID string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM workspace_ai_holds WHERE id = $1`, holdID)
	return err
}

// SettleAICredit ends a call: the hold goes away and the cost is debited, in one
// transaction. The last call may leave the balance below zero; none starts after it.
func (s *Store) SettleAICredit(ctx context.Context, holdID string, d AIDebit) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if d.CostMicro <= 0 {
		return errors.New("a debit must cost something")
	}
	// Only when it is not what was charged: a missing value means the same.
	var house *int64
	if d.HouseCostMicro > d.CostMicro {
		house = &d.HouseCostMicro
	}
	if _, err := tx.Exec(ctx, `UPDATE workspace_ai_balances SET balance_micro = balance_micro - $1 WHERE workspace_id = `+thisWorkspace,
		d.CostMicro); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_ai_entries
		(id, user_id, kind, amount_micro, response_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, house_cost_micro)
		VALUES ($1, $2, 'debit', $3, $4, $5, $6, $7, $8, $9, $10)`,
		NewID(), d.UserID, -d.CostMicro, d.ResponseID, d.Model, d.InputTokens, d.OutputTokens, d.CacheReadTokens, d.CacheWriteTokens, house); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM workspace_ai_holds WHERE id = $1`, holdID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AIUserKey is one of the person's own keys as stored: sealed, plus its last four characters.
type AIUserKey struct {
	Provider   string
	Ciphertext []byte
	Hint       string
}

// AIChoice is which of their keys the person uses, and with which model ("" = the provider's default).
type AIChoice struct {
	Provider string
	Model    string
}

// AIKeys returns every key the person stored, one per provider.
func (s *Store) AIKeys(ctx context.Context, userID string) ([]AIUserKey, error) {
	rows, err := s.db.Query(ctx, `SELECT provider, ciphertext, hint FROM ai_provider_keys WHERE user_id = $1 ORDER BY provider`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (AIUserKey, error) {
		var k AIUserKey
		return k, r.Scan(&k.Provider, &k.Ciphertext, &k.Hint)
	})
}

// AIKey returns the person's stored key for a provider, or ErrNotFound.
func (s *Store) AIKey(ctx context.Context, userID, provider string) (AIUserKey, error) {
	k := AIUserKey{Provider: provider}
	err := s.db.QueryRow(ctx, `SELECT ciphertext, hint FROM ai_provider_keys WHERE user_id = $1 AND provider = $2`,
		userID, provider).Scan(&k.Ciphertext, &k.Hint)
	if errors.Is(err, pgx.ErrNoRows) {
		return k, ErrNotFound
	}
	return k, err
}

// SetAIKey stores or replaces the person's sealed key for a provider. The first key a
// person stores becomes the one in use; a later one does not take the place of the first.
func (s *Store) SetAIKey(ctx context.Context, userID string, k AIUserKey) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `INSERT INTO ai_provider_keys (user_id, provider, ciphertext, hint) VALUES ($1, $2, $3, $4)
		ON CONFLICT (user_id, provider) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, hint = EXCLUDED.hint, updated_at = now()`,
		userID, k.Provider, k.Ciphertext, k.Hint); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO ai_user_choice (user_id, provider) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING`,
		userID, k.Provider); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// DeleteAIKey removes the person's key for a provider; there being none is not an error.
// If it was the one in use, another stored key takes its place, or none.
func (s *Store) DeleteAIKey(ctx context.Context, userID, provider string) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `DELETE FROM ai_provider_keys WHERE user_id = $1 AND provider = $2`, userID, provider); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM ai_user_choice WHERE user_id = $1 AND provider = $2`, userID, provider); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO ai_user_choice (user_id, provider)
		SELECT user_id, provider FROM ai_provider_keys WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1
		ON CONFLICT (user_id) DO NOTHING`, userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AIChoice returns which key the person uses, or ErrNotFound when they have none.
func (s *Store) AIChoice(ctx context.Context, userID string) (AIChoice, error) {
	var c AIChoice
	err := s.db.QueryRow(ctx, `SELECT provider, model FROM ai_user_choice WHERE user_id = $1`, userID).Scan(&c.Provider, &c.Model)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

// SetAIChoice makes one of the person's stored keys the one in use, with a model. It is
// ErrNotFound when the person has no key for that provider.
func (s *Store) SetAIChoice(ctx context.Context, userID string, c AIChoice) error {
	tag, err := s.db.Exec(ctx, `INSERT INTO ai_user_choice (user_id, provider, model)
		SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM ai_provider_keys WHERE user_id = $1 AND provider = $2)
		ON CONFLICT (user_id) DO UPDATE SET provider = EXCLUDED.provider, model = EXCLUDED.model, updated_at = now()`,
		userID, c.Provider, c.Model)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

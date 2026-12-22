package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// ErrNoCredit is returned when a person has no balance left to start a call.
var ErrNoCredit = errors.New("no AI credit")

// AIDebit is one charge to a person's credit, as the provider reported it.
type AIDebit struct {
	UserID           string
	ResponseID       string
	Model            string
	InputTokens      int64
	OutputTokens     int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	// CostMicro is what the call cost, in micro-dollars, always above zero.
	CostMicro int64
}

// GrantAICredit gives amount to the person once. It reports whether it did: a
// second call, even a concurrent one, changes nothing.
func (s *Store) GrantAICredit(ctx context.Context, userID string, amount int64) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `INSERT INTO ai_credit_entries (id, user_id, kind, amount_micro)
		VALUES ($1, $2, 'grant', $3) ON CONFLICT DO NOTHING`, NewID(), userID, amount)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	if _, err := tx.Exec(ctx, `INSERT INTO ai_credit_balances (user_id, balance_micro) VALUES ($1, $2)
		ON CONFLICT (user_id) DO UPDATE SET balance_micro = ai_credit_balances.balance_micro + EXCLUDED.balance_micro`,
		userID, amount); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// AICreditBalance returns the balance in micro-dollars; no row means no credit yet.
func (s *Store) AICreditBalance(ctx context.Context, userID string) (int64, error) {
	var b int64
	err := s.pool.QueryRow(ctx, `SELECT balance_micro FROM ai_credit_balances WHERE user_id = $1`, userID).Scan(&b)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	return b, err
}

// AICreditGranted returns what the person received once, in micro-dollars; 0 before the grant.
// It is read from the ledger: the amount of the grant changed over time.
func (s *Store) AICreditGranted(ctx context.Context, userID string) (int64, error) {
	var a int64
	err := s.pool.QueryRow(ctx, `SELECT amount_micro FROM ai_credit_entries WHERE user_id = $1 AND kind = 'grant'`, userID).Scan(&a)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	return a, err
}

// ReserveAICredit starts a call: it holds hold micro-dollars, the most the call may
// cost, and refuses with ErrNoCredit unless the balance minus the holds of the calls
// already running is above zero. The row lock makes two calls at once count each other.
func (s *Store) ReserveAICredit(ctx context.Context, userID string, hold int64, ttl time.Duration) (string, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var balance int64
	err = tx.QueryRow(ctx, `SELECT balance_micro FROM ai_credit_balances WHERE user_id = $1 FOR UPDATE`, userID).Scan(&balance)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoCredit
	}
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM ai_credit_holds WHERE user_id = $1 AND expires_at <= now()`, userID); err != nil {
		return "", err
	}
	var held int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(sum(amount_micro), 0) FROM ai_credit_holds WHERE user_id = $1`, userID).Scan(&held); err != nil {
		return "", err
	}
	if balance-held <= 0 {
		return "", ErrNoCredit
	}
	id := NewID()
	if _, err := tx.Exec(ctx, `INSERT INTO ai_credit_holds (id, user_id, amount_micro, expires_at)
		VALUES ($1, $2, $3, now() + make_interval(secs => $4))`, id, userID, hold, ttl.Seconds()); err != nil {
		return "", err
	}
	return id, tx.Commit(ctx)
}

// ReleaseAICredit drops a hold whose call did not end in a charge.
func (s *Store) ReleaseAICredit(ctx context.Context, holdID string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM ai_credit_holds WHERE id = $1`, holdID)
	return err
}

// SettleAICredit ends a call: the hold goes away and the cost is debited, in one
// transaction. The last call may leave the balance below zero; none starts after it.
func (s *Store) SettleAICredit(ctx context.Context, holdID string, d AIDebit) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if d.CostMicro <= 0 {
		return errors.New("a debit must cost something")
	}
	if _, err := tx.Exec(ctx, `UPDATE ai_credit_balances SET balance_micro = balance_micro - $2 WHERE user_id = $1`,
		d.UserID, d.CostMicro); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO ai_credit_entries
		(id, user_id, kind, amount_micro, response_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
		VALUES ($1, $2, 'debit', $3, $4, $5, $6, $7, $8, $9)`,
		NewID(), d.UserID, -d.CostMicro, d.ResponseID, d.Model, d.InputTokens, d.OutputTokens, d.CacheReadTokens, d.CacheWriteTokens); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM ai_credit_holds WHERE id = $1`, holdID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AIUserKey is the person's own key as stored: sealed, plus its last four characters.
type AIUserKey struct {
	Ciphertext []byte
	Hint       string
}

// AIKey returns the person's stored key, or ErrNotFound.
func (s *Store) AIKey(ctx context.Context, userID string) (AIUserKey, error) {
	var k AIUserKey
	err := s.pool.QueryRow(ctx, `SELECT ciphertext, hint FROM ai_user_keys WHERE user_id = $1`, userID).Scan(&k.Ciphertext, &k.Hint)
	if errors.Is(err, pgx.ErrNoRows) {
		return k, ErrNotFound
	}
	return k, err
}

// SetAIKey stores or replaces the person's sealed key.
func (s *Store) SetAIKey(ctx context.Context, userID string, k AIUserKey) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO ai_user_keys (user_id, ciphertext, hint) VALUES ($1, $2, $3)
		ON CONFLICT (user_id) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, hint = EXCLUDED.hint, updated_at = now()`,
		userID, k.Ciphertext, k.Hint)
	return err
}

// DeleteAIKey removes the person's key; there being none is not an error.
func (s *Store) DeleteAIKey(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM ai_user_keys WHERE user_id = $1`, userID)
	return err
}

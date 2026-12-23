package store

import (
	"context"
	"encoding/hex"
	"time"

	"github.com/jackc/pgx/v5"
)

// Acceptance is one version of the terms and of the privacy page that a person accepted.
type Acceptance struct {
	Version    string    `json:"version"`
	AcceptedAt time.Time `json:"acceptedAt"`
	// TextHash is the SHA-256, in hexadecimal, of the text as it was published.
	TextHash string `json:"textHash"`
}

// HasAccepted reports whether the person accepted this version.
func (s *Store) HasAccepted(ctx context.Context, userID, version string) (bool, error) {
	var yes bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM legal_acceptances WHERE user_id = $1 AND version = $2::date)`, userID, version).Scan(&yes)
	return yes, err
}

// Accept records that the person accepted this version, now. The first acceptance of a
// version is the one that stays: accepting it again changes nothing.
func (s *Store) Accept(ctx context.Context, userID, version string, textHash []byte) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO legal_acceptances (user_id, version, text_hash) VALUES ($1, $2::date, $3)
		ON CONFLICT (user_id, version) DO NOTHING`, userID, version, textHash)
	return notFound(err)
}

// Acceptances lists what a person accepted, oldest first.
func (s *Store) Acceptances(ctx context.Context, userID string) ([]Acceptance, error) {
	rows, err := s.pool.Query(ctx, `SELECT to_char(version, 'YYYY-MM-DD'), accepted_at, text_hash FROM legal_acceptances
		WHERE user_id = $1 ORDER BY accepted_at, version`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Acceptance, error) {
		var a Acceptance
		var hash []byte
		err := r.Scan(&a.Version, &a.AcceptedAt, &hash)
		a.TextHash = hex.EncodeToString(hash)
		return a, err
	})
}

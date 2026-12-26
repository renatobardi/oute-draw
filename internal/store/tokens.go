package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// TokenPrefix starts every API token, so a leaked one is easy to recognise.
const TokenPrefix = "draw_"

// maxTokens is how many usable tokens one user may hold.
const maxTokens = 20

// Why a known token does not open anything. Both come with the token filled in, so
// the attempt can be recorded.
var (
	ErrTokenRevoked = errors.New("token revoked")
	ErrTokenExpired = errors.New("token expired")
	ErrTooMany      = errors.New("too many tokens")
)

// APIToken is a personal token, without its secret.
type APIToken struct {
	ID string `json:"id"`
	// UserEmail says whose it is, for an admin looking at everybody's.
	UserID    string `json:"userId"`
	UserEmail string `json:"userEmail"`
	Name      string `json:"name"`
	// Hint is the end of the secret, to tell tokens apart.
	Hint       string     `json:"hint"`
	Scopes     []string   `json:"scopes"`
	CreatedAt  time.Time  `json:"createdAt"`
	ExpiresAt  time.Time  `json:"expiresAt"`
	LastUsedAt *time.Time `json:"lastUsedAt"`
	RevokedAt  *time.Time `json:"revokedAt"`
	// Client is the name of the client of a connection made by OAuth (oauth.go): empty for a
	// token the person created and pasted. The client wrote it.
	Client string `json:"client,omitempty"`
	// LastStatus is how the latest call with it was answered, refused or not; nil when there
	// is none in the trail. A client that asks /mcp for a stream of events is told 405, which
	// says nothing of the connection: it does not count. Only ListTokens fills it.
	LastStatus *int `json:"lastStatus,omitempty"`
	// WorkspaceID is the workspace the token works in; only UseToken fills it.
	WorkspaceID string `json:"-"`
}

const tokenCols = `t.id, t.user_id, u.email, t.name, t.hint, t.scopes, t.created_at, t.expires_at, t.last_used_at, t.revoked_at,
	coalesce((SELECT c.name FROM oauth_clients c WHERE c.id = t.client_id), '')`

func scanToken(r pgx.Row, t *APIToken, extra ...any) error {
	return r.Scan(append([]any{&t.ID, &t.UserID, &t.UserEmail, &t.Name, &t.Hint, &t.Scopes,
		&t.CreatedAt, &t.ExpiresAt, &t.LastUsedAt, &t.RevokedAt, &t.Client}, extra...)...)
}

// The secret has 256 random bits, so a plain hash is enough: there is nothing to guess.
func hashToken(secret string) []byte {
	h := sha256.Sum256([]byte(secret))
	return h[:]
}

// CreateToken returns the token and its secret, which cannot be read again.
func (s *Store) CreateToken(ctx context.Context, userID, name string, scopes []string, expiresAt time.Time) (APIToken, string, error) {
	var b [32]byte
	_, _ = rand.Read(b[:])
	secret := TokenPrefix + base64.RawURLEncoding.EncodeToString(b[:])
	var t APIToken
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return t, "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// The row lock makes two requests at once count each other.
	var n int
	if _, err := tx.Exec(ctx, `SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, userID); err != nil {
		return t, "", err
	}
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM api_tokens WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`, userID).Scan(&n); err != nil {
		return t, "", err
	}
	if n >= maxTokens {
		return t, "", ErrTooMany
	}
	err = scanToken(tx.QueryRow(ctx, `WITH t AS (
			INSERT INTO api_tokens (id, user_id, name, hash, hint, scopes, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *)
		SELECT `+tokenCols+` FROM t JOIN users u ON u.id = t.user_id`,
		NewID(), userID, name, hashToken(secret), secret[len(secret)-4:], scopes, expiresAt), &t)
	if err != nil {
		return t, "", err
	}
	return t, secret, tx.Commit(ctx)
}

// ListTokens lists the tokens of one user, or everybody's when userID is "".
func (s *Store) ListTokens(ctx context.Context, userID string) ([]APIToken, error) {
	rows, err := s.db.Query(ctx, `SELECT `+tokenCols+`, (SELECT c.status FROM api_calls c WHERE c.token_id = t.id
			AND NOT (c.route = '/mcp' AND c.status = 405) ORDER BY c.id DESC LIMIT 1)
		FROM api_tokens t JOIN users u ON u.id = t.user_id
		WHERE $1 = '' OR t.user_id::text = $1 ORDER BY t.revoked_at IS NOT NULL, t.created_at DESC LIMIT 500`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (APIToken, error) {
		var t APIToken
		err := scanToken(r, &t, &t.LastStatus)
		return t, err
	})
}

// RevokeToken ends a token at once. userID limits it to that user's tokens; "" does not.
func (s *Store) RevokeToken(ctx context.Context, id, userID string) error {
	tag, err := s.db.Exec(ctx, `UPDATE api_tokens SET revoked_at = coalesce(revoked_at, now())
		WHERE id = $1 AND ($2 = '' OR user_id::text = $2)`, id, userID)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// UseToken resolves a secret to its token and user, whose role the caller finds in the
// workspace of the token. The access token of a connection (oauth.go) is one more secret:
// it expires sooner, and the connection goes on with the next one. It always asks the database: a
// revocation, an expiry or a change of role counts from the next call on.
func (s *Store) UseToken(ctx context.Context, secret string) (APIToken, User, error) {
	var t APIToken
	var u User
	if !strings.HasPrefix(secret, TokenPrefix) || len(secret) != len(TokenPrefix)+43 {
		return t, u, ErrNotFound
	}
	var expired bool
	err := scanToken(s.everyWorkspace().QueryRow(ctx, `SELECT `+tokenCols+`, t.expires_at <= now() OR coalesce(t.access_expires_at <= now(), false), u.name, t.workspace_id
		FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = $1`, hashToken(secret)), &t, &expired, &u.Name, &t.WorkspaceID)
	if err != nil {
		return t, u, notFound(err)
	}
	u.ID, u.Email = t.UserID, t.UserEmail
	if t.RevokedAt != nil {
		return t, u, ErrTokenRevoked
	}
	if expired {
		return t, u, ErrTokenExpired
	}
	return t, u, nil
}

// APICall is one line of the audit trail.
type APICall struct {
	At         time.Time `json:"at"`
	TokenID    string    `json:"tokenId"`
	TokenName  string    `json:"tokenName"`
	UserEmail  string    `json:"userEmail"`
	Method     string    `json:"method"`
	Route      string    `json:"route"`
	Tool       string    `json:"tool"`
	SceneID    string    `json:"sceneId"`
	Status     int       `json:"status"`
	DurationMS int64     `json:"durationMs"`
}

// RecordCall adds a line to the trail and marks the token as used, unless the call was
// refused (401: the owner is no longer listed).
func (s *Store) RecordCall(ctx context.Context, c APICall) error {
	_, err := s.db.Exec(ctx, `WITH used AS (UPDATE api_tokens SET last_used_at = now() WHERE id = $1 AND revoked_at IS NULL AND $6::int <> 401)
		INSERT INTO api_calls (token_id, method, route, tool, scene_id, status, duration_ms) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		c.TokenID, c.Method, c.Route, c.Tool, c.SceneID, c.Status, c.DurationMS)
	return err
}

// ListCalls returns the latest calls of one user's tokens, or everybody's when userID is "".
func (s *Store) ListCalls(ctx context.Context, userID string, limit int) ([]APICall, error) {
	rows, err := s.db.Query(ctx, `SELECT c.at, c.token_id, t.name, u.email, c.method, c.route, c.tool, c.scene_id, c.status, c.duration_ms
		FROM api_calls c JOIN api_tokens t ON t.id = c.token_id JOIN users u ON u.id = t.user_id
		WHERE $1 = '' OR t.user_id::text = $1 ORDER BY c.id DESC LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (APICall, error) {
		var c APICall
		return c, r.Scan(&c.At, &c.TokenID, &c.TokenName, &c.UserEmail, &c.Method, &c.Route, &c.Tool, &c.SceneID, &c.Status, &c.DurationMS)
	})
}

// PruneCalls drops the trail older than keep.
func (s *Store) PruneCalls(ctx context.Context, keep time.Duration) (int64, error) {
	tag, err := s.everyWorkspace().Exec(ctx, `DELETE FROM api_calls WHERE at < $1`, time.Now().Add(-keep))
	return tag.RowsAffected(), err
}

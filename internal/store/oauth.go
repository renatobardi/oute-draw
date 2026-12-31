package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// OAuth (#366): a client registers itself, a person approves it for one workspace, and what
// comes out is a row of api_tokens with a short-lived access token and a refresh token that
// changes at every use. Nothing here decides who the person is: the server does, at the
// consent, behind the login.

// The secrets a client holds. The access token has the shape of a pasted one, so the gate
// reads both alike; the other two start differently, and the gate never takes them.
const (
	CodePrefix    = "drawc_"
	RefreshPrefix = "drawr_"
)

// ErrGrant is every reason a code or a refresh token is not taken. The client is told only
// that; the reason goes to the log.
type ErrGrant struct{ Why string }

func (e *ErrGrant) Error() string { return "oauth: " + e.Why }

func refused(why string) error { return &ErrGrant{why} }

// OAuthClient is a registered client. It has no secret.
type OAuthClient struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	RedirectURIs []string  `json:"redirectUris"`
	CreatedAt    time.Time `json:"createdAt"`
}

// OAuthGrant is what a client gets for a code or for a refresh token.
type OAuthGrant struct {
	Access, Refresh string
	Scopes          []string
	AccessExpires   time.Time
	TokenID         string
}

func newSecret(prefix string) string {
	var b [32]byte
	_, _ = rand.Read(b[:])
	return prefix + base64.RawURLEncoding.EncodeToString(b[:])
}

// RegisterClient keeps a new client. limit bounds how many there are at all: registering
// needs no login, and each one is a row. With no room left, the oldest client that nobody
// approved and that is older than grace gives up its place, so a flood of registrations
// does not keep everybody else out until the daily pruning.
func (s *Store) RegisterClient(ctx context.Context, name string, redirectURIs []string, limit int, grace time.Duration) (OAuthClient, error) {
	c := OAuthClient{ID: NewID(), Name: name, RedirectURIs: redirectURIs}
	const insert = `INSERT INTO oauth_clients (id, name, redirect_uris)
		SELECT $1, $2, $3 WHERE (SELECT count(*) FROM oauth_clients) < $4 RETURNING created_at`
	err := s.pool.QueryRow(ctx, insert, c.ID, name, redirectURIs, limit).Scan(&c.CreatedAt)
	if !errors.Is(err, pgx.ErrNoRows) {
		return c, err
	}
	// One leaves and one comes in, or neither.
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return c, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// One at a time: two that counted the same excess would each drop it.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw: oauth clients'))`); err != nil {
		return c, err
	}
	// A client nobody approved has no code and no connection. Registrations that arrive
	// together can leave the list a little over the limit: the excess leaves too.
	if _, err := tx.Exec(ctx, `DELETE FROM oauth_clients WHERE id IN (SELECT id FROM oauth_clients
		WHERE approved_at IS NULL AND created_at < $1 ORDER BY created_at
		LIMIT greatest((SELECT count(*) FROM oauth_clients) - $2 + 1, 0) FOR UPDATE SKIP LOCKED)`,
		time.Now().Add(-grace), limit); err != nil {
		return c, err
	}
	err = tx.QueryRow(ctx, insert, c.ID, name, redirectURIs, limit).Scan(&c.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, ErrTooMany
	}
	if err != nil {
		return c, err
	}
	return c, tx.Commit(ctx)
}

// Client finds a registered client. An id that is not one is not found, like one that was never issued.
func (s *Store) Client(ctx context.Context, id string) (OAuthClient, error) {
	c := OAuthClient{ID: id}
	if !isUUID(id) {
		return c, ErrNotFound
	}
	err := s.pool.QueryRow(ctx, `SELECT name, redirect_uris, created_at FROM oauth_clients WHERE id = $1`, id).
		Scan(&c.Name, &c.RedirectURIs, &c.CreatedAt)
	return c, notFound(err)
}

// PruneClients drops the clients nobody holds a connection of: one that was never approved
// after unapproved, and one whose connections are all gone after idle. It drops the codes
// that expired too.
func (s *Store) PruneClients(ctx context.Context, unapproved, idle time.Duration) (int64, error) {
	now := time.Now()
	if _, err := s.everyWorkspace().Exec(ctx, `DELETE FROM oauth_codes WHERE expires_at < $1`, now.Add(-time.Hour)); err != nil {
		return 0, err
	}
	// A revoked connection keeps its row for the trail, and with it the client's name.
	tag, err := s.everyWorkspace().Exec(ctx, `DELETE FROM oauth_clients c
		WHERE NOT EXISTS (SELECT 1 FROM api_tokens t WHERE t.client_id = c.id)
			AND ((c.approved_at IS NULL AND c.created_at < $1) OR coalesce(c.approved_at, c.created_at) < $2)`,
		now.Add(-unapproved), now.Add(-idle))
	return tag.RowsAffected(), err
}

// CreateCode is the person's yes: a code the client trades, once and soon, for a connection
// to the workspace of the context.
func (s *Store) CreateCode(ctx context.Context, clientID, userID string, scopes []string, redirectURI, challenge string, ttl time.Duration) (string, error) {
	code := newSecret(CodePrefix)
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `INSERT INTO oauth_codes (hash, client_id, user_id, scopes, redirect_uri, challenge, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`, hashToken(code), clientID, userID, scopes, redirectURI, challenge, time.Now().Add(ttl)); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `UPDATE oauth_clients SET approved_at = now() WHERE id = $1`, clientID); err != nil {
		return "", err
	}
	return code, tx.Commit(ctx)
}

// challengeOf is the S256 challenge of a verifier.
func challengeOf(verifier string) string {
	h := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(h[:])
}

// RedeemCode trades a code for a connection. A code counts as used from the first time it
// is shown, right or wrong; shown again, it also ends the connection it made.
func (s *Store) RedeemCode(ctx context.Context, code, clientID, redirectURI, verifier string, accessTTL, life time.Duration) (OAuthGrant, error) {
	var g OAuthGrant
	if !strings.HasPrefix(code, CodePrefix) || len(code) != len(CodePrefix)+43 {
		return g, refused("not a code")
	}
	hash := hashToken(code)
	tx, err := s.everyWorkspace().Begin(ctx)
	if err != nil {
		return g, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var (
		client, user, ws, redirect, challenge string
		live                                  bool
	)
	err = tx.QueryRow(ctx, `UPDATE oauth_codes SET used_at = now() WHERE hash = $1 AND used_at IS NULL
		RETURNING client_id, user_id, workspace_id, scopes, redirect_uri, challenge, expires_at > now()`, hash).
		Scan(&client, &user, &ws, &g.Scopes, &redirect, &challenge, &live)
	if errors.Is(err, pgx.ErrNoRows) {
		tag, err := tx.Exec(ctx, `UPDATE api_tokens SET revoked_at = coalesce(revoked_at, now())
			WHERE id = (SELECT token_id FROM oauth_codes WHERE hash = $1)`, hash)
		if err != nil {
			return g, err
		}
		if err := tx.Commit(ctx); err != nil {
			return g, err
		}
		if tag.RowsAffected() > 0 {
			return g, refused("code used twice: its connection was ended")
		}
		return g, refused("unknown or used code")
	}
	if err != nil {
		return g, err
	}
	// From here on a refusal still commits: the code stays used.
	fail := func(why string) (OAuthGrant, error) {
		if err := tx.Commit(ctx); err != nil {
			return OAuthGrant{}, err
		}
		return OAuthGrant{}, refused(why)
	}
	switch {
	case !live:
		return fail("expired code")
	case client != clientID:
		return fail("code of another client")
	case redirect != redirectURI:
		return fail("another redirect address")
	case subtle.ConstantTimeCompare([]byte(challengeOf(verifier)), []byte(challenge)) != 1:
		return fail("wrong code verifier")
	}
	// Whoever left the workspace since the yes gets nothing; the lock makes two codes of one
	// person count each other's connection.
	var name string
	err = tx.QueryRow(ctx, `SELECT c.name FROM oauth_clients c, users u
		WHERE c.id = $1 AND u.id = $2 AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.workspace_id = $3)
		FOR UPDATE OF u`, client, user, ws).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) {
		return fail("no longer a member of the workspace")
	}
	if err != nil {
		return g, err
	}
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM api_tokens WHERE user_id = $1 AND workspace_id = $2
		AND revoked_at IS NULL AND expires_at > now()`, user, ws).Scan(&n); err != nil {
		return g, err
	}
	if n >= maxTokens {
		return fail("too many tokens")
	}
	now := time.Now()
	g.TokenID, g.Access, g.Refresh, g.AccessExpires = NewID(), newSecret(TokenPrefix), newSecret(RefreshPrefix), now.Add(accessTTL)
	if _, err := tx.Exec(ctx, `INSERT INTO api_tokens (id, workspace_id, user_id, name, hash, hint, scopes, expires_at, client_id, access_expires_at, refresh_hash)
		VALUES ($1, $2, $3, $4, $5, '', $6, $7, $8, $9, $10)`,
		g.TokenID, ws, user, name, hashToken(g.Access), g.Scopes, now.Add(life), client, g.AccessExpires, hashToken(g.Refresh)); err != nil {
		return g, err
	}
	if _, err := tx.Exec(ctx, `UPDATE oauth_codes SET token_id = $2 WHERE hash = $1`, hash, g.TokenID); err != nil {
		return g, err
	}
	return g, tx.Commit(ctx)
}

// RefreshGrant trades a refresh token for a new pair, and the connection lives another
// life from now. The one before the current, shown again, ends the connection: somebody
// else holds a copy.
func (s *Store) RefreshGrant(ctx context.Context, refresh, clientID string, accessTTL, life time.Duration) (OAuthGrant, error) {
	var g OAuthGrant
	if !strings.HasPrefix(refresh, RefreshPrefix) || len(refresh) != len(RefreshPrefix)+43 {
		return g, refused("not a refresh token")
	}
	hash := hashToken(refresh)
	tx, err := s.everyWorkspace().Begin(ctx)
	if err != nil {
		return g, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var (
		client       string
		dead, member bool
	)
	err = tx.QueryRow(ctx, `SELECT t.id, t.client_id, t.scopes, t.revoked_at IS NOT NULL OR t.expires_at <= now(),
			EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = t.user_id AND m.workspace_id = t.workspace_id)
		FROM api_tokens t WHERE t.refresh_hash = $1 FOR UPDATE OF t`, hash).Scan(&g.TokenID, &client, &g.Scopes, &dead, &member)
	if errors.Is(err, pgx.ErrNoRows) {
		tag, err := tx.Exec(ctx, `UPDATE api_tokens SET revoked_at = now() WHERE refresh_prev = $1 AND revoked_at IS NULL`, hash)
		if err != nil {
			return g, err
		}
		if err := tx.Commit(ctx); err != nil {
			return g, err
		}
		if tag.RowsAffected() > 0 {
			return g, refused("refresh token used twice: its connection was ended")
		}
		return g, refused("unknown refresh token")
	}
	if err != nil {
		return g, err
	}
	switch {
	case client != clientID:
		return g, refused("refresh token of another client")
	case dead:
		return g, refused("connection revoked or expired")
	case !member:
		return g, refused("no longer a member of the workspace")
	}
	now := time.Now()
	g.Access, g.Refresh, g.AccessExpires = newSecret(TokenPrefix), newSecret(RefreshPrefix), now.Add(accessTTL)
	if _, err := tx.Exec(ctx, `UPDATE api_tokens SET hash = $2, refresh_hash = $3, refresh_prev = $4, access_expires_at = $5, expires_at = $6
		WHERE id = $1`, g.TokenID, hashToken(g.Access), hashToken(g.Refresh), hash, g.AccessExpires, now.Add(life)); err != nil {
		return g, err
	}
	return g, tx.Commit(ctx)
}

// RevokeGrant ends the connection a client names by its access or refresh token. It says
// nothing about whether there was one.
func (s *Store) RevokeGrant(ctx context.Context, secret, clientID string) error {
	if !isUUID(clientID) {
		return nil
	}
	_, err := s.everyWorkspace().Exec(ctx, `UPDATE api_tokens SET revoked_at = coalesce(revoked_at, now())
		WHERE client_id = $2 AND (hash = $1 OR refresh_hash = $1)`, hashToken(secret), clientID)
	return err
}

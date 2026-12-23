package store

// The tokens of share links and of embeds are not kept in the clear (#291). A row has the
// token's hash (hashToken; a token is 24 random bytes, so a plain hash cannot be searched
// back), which is what a request is looked up by, and the token sealed with a key
// derived from DRAW_SECRET, so the share screen can show the address again. Whoever holds
// a copy of the database holds neither the tokens nor the key.
//
// Looking up does not need the key: with another DRAW_SECRET every link goes on opening,
// and only the address of the ones made before can no longer be shown.
//
// Rows from before keep the clear token until `oute-draw -links clear`: the binary of
// before looks a link up by it, and the deploy may still fall back to that binary.

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// tokenBox seals link tokens with AES-256-GCM. The table and the id of the row are bound
// to the ciphertext: a sealed token copied into another row does not open.
type tokenBox struct{ aead cipher.AEAD }

var (
	errNoSecret    = errors.New("store: no secret to seal link tokens with")
	errTokenSealed = errors.New("sealed link token does not open")
)

// WithSecret returns the same store able to seal and open link tokens. Without it, none
// can be created: a token is never written in the clear for want of a key.
func (s *Store) WithSecret(secret []byte) *Store {
	out := *s
	out.box = nil
	if len(secret) == 0 {
		return &out
	}
	// A key of its own, told apart by the label from what else DRAW_SECRET signs.
	m := hmac.New(sha256.New, secret)
	m.Write([]byte("oute-draw link tokens v1"))
	block, err := aes.NewCipher(m.Sum(nil))
	if err != nil {
		return &out // not reached: 32 bytes is always a valid key
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return &out
	}
	out.box = &tokenBox{aead: aead}
	return &out
}

// seal returns nonce || ciphertext.
func (b *tokenBox) seal(table, id, token string) ([]byte, error) {
	if b == nil {
		return nil, errNoSecret
	}
	nonce := make([]byte, b.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return b.aead.Seal(nonce, nonce, []byte(token), []byte(table+"\x00"+id)), nil
}

// open also checks the token against the hash of the row: an address is only shown if it
// is the one that opens this link.
func (b *tokenBox) open(table, id string, sealed, hash []byte) (string, error) {
	if b == nil {
		return "", errNoSecret
	}
	n := b.aead.NonceSize()
	if len(sealed) < n {
		return "", errTokenSealed
	}
	plain, err := b.aead.Open(nil, sealed[:n], sealed[n:], []byte(table+"\x00"+id))
	if err != nil || !hmac.Equal(hashToken(string(plain)), hash) {
		return "", errTokenSealed
	}
	return string(plain), nil
}

// shown is the token of a row as the share screen gets it: empty when it cannot be read,
// which the screen says. The link itself goes on working.
func (b *tokenBox) shown(table, id, clear string, sealed, hash []byte) string {
	if clear != "" {
		return clear
	}
	token, _ := b.open(table, id, sealed, hash)
	return token
}

const (
	shareTable = "share_links"
	embedTable = "embed_tokens"
)

// Actions on the clear tokens of before.
const (
	LinksStatus  = "status"  // counts, and writes nothing
	LinksClear   = "clear"   // seals the clear tokens and erases them
	LinksRestore = "restore" // writes the clear tokens back, for the binary of before
)

// LinksReport is how the link and embed tokens are stored after an action.
type LinksReport struct {
	Clear int // in the clear
	// Sealed have no clear token; Unreadable, of those, do not open with this secret (or
	// were tampered with): they work, and their address cannot be shown nor restored.
	Sealed, Unreadable int
	// ClearRevoked are revoked tokens in the clear. They open nothing.
	ClearRevoked int
}

// linksLock keeps two runs of LinkTokens apart.
const linksLock = `SELECT pg_advisory_xact_lock(hashtext('oute-draw-links'))`

// LinkTokens runs one of the actions above over every workspace, in one transaction. The
// app may be running: a link being opened does not wait for it, and one being revoked
// waits for the commit.
func (s *Store) LinkTokens(ctx context.Context, action string) (LinksReport, error) {
	var rep LinksReport
	if action != LinksStatus && action != LinksClear && action != LinksRestore {
		return rep, fmt.Errorf("unknown links action %q", action)
	}
	if s.box == nil {
		return rep, errNoSecret
	}
	tx, err := s.everyWorkspace().Begin(ctx)
	if err != nil {
		return rep, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, linksLock); err != nil {
		return rep, err
	}
	for _, table := range []string{shareTable, embedTable} {
		if err := s.linkTable(ctx, tx, table, action, &rep); err != nil {
			return LinksReport{}, err
		}
	}
	if action == LinksClear {
		if _, err := tx.Exec(ctx, `UPDATE revoked_links SET token = '' WHERE token <> ''`); err != nil {
			return LinksReport{}, err
		}
	}
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM revoked_links WHERE token <> ''`).Scan(&rep.ClearRevoked); err != nil {
		return LinksReport{}, err
	}
	return rep, tx.Commit(ctx)
}

func (s *Store) linkTable(ctx context.Context, tx pgx.Tx, table, action string, rep *LinksReport) error {
	type row struct {
		ID, Token    string
		Sealed, Hash []byte
	}
	query := `SELECT id, token, token_sealed, token_hash FROM ` + table
	if action != LinksStatus {
		query += ` ORDER BY id FOR UPDATE`
	}
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return err
	}
	for _, r := range list {
		if r.Token != "" {
			if action != LinksClear {
				rep.Clear++
				continue
			}
			// Erasing a token whose hash is not its own would lose the link.
			if !hmac.Equal(hashToken(r.Token), r.Hash) {
				return fmt.Errorf("%s %s: the hash is not the token's; nothing was written", table, r.ID)
			}
			sealed, err := s.box.seal(table, r.ID, r.Token)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE `+table+` SET token = '', token_sealed = $2 WHERE id = $1`, r.ID, sealed); err != nil {
				return err
			}
			rep.Sealed++
			continue
		}
		token, err := s.box.open(table, r.ID, r.Sealed, r.Hash)
		switch {
		case err != nil:
			rep.Sealed++
			rep.Unreadable++
		case action == LinksRestore:
			if _, err := tx.Exec(ctx, `UPDATE `+table+` SET token = $2 WHERE id = $1`, r.ID, token); err != nil {
				return err
			}
			rep.Clear++
		default:
			rep.Sealed++
		}
	}
	return nil
}

// ClearLinkTokens counts the live tokens still in the clear, in every workspace.
func (s *Store) ClearLinkTokens(ctx context.Context) (int, error) {
	var n int
	err := s.everyWorkspace().QueryRow(ctx, `SELECT (SELECT count(*) FROM share_links WHERE token <> '')
		+ (SELECT count(*) FROM embed_tokens WHERE token <> '')`).Scan(&n)
	return n, err
}

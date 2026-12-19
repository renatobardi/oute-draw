package ai

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
)

// Box seals the people's own keys with AES-256-GCM. The person's id is bound to the
// ciphertext, so a sealed key copied into another person's row does not open.
type Box struct{ aead cipher.AEAD }

// ParseSecretKey reads DRAW_SECRET_KEY: 64 hexadecimal characters (openssl rand -hex 32).
func ParseSecretKey(s string) ([]byte, error) {
	k, err := hex.DecodeString(s)
	if err != nil || len(k) != 32 {
		return nil, errors.New("must be 64 hexadecimal characters (openssl rand -hex 32)")
	}
	return k, nil
}

func NewBox(key []byte) (*Box, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("secret key: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Box{aead: aead}, nil
}

// Seal returns nonce || ciphertext.
func (b *Box) Seal(userID, plain string) ([]byte, error) {
	nonce := make([]byte, b.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return b.aead.Seal(nonce, nonce, []byte(plain), []byte(userID)), nil
}

func (b *Box) Open(userID string, sealed []byte) (string, error) {
	n := b.aead.NonceSize()
	if len(sealed) < n {
		return "", errors.New("sealed key too short")
	}
	plain, err := b.aead.Open(nil, sealed[:n], sealed[n:], []byte(userID))
	if err != nil {
		return "", errors.New("sealed key does not open")
	}
	return string(plain), nil
}

// keyShape is what the provider's keys look like. It is a closed list of characters on
// purpose: anything else is refused before it reaches the database, a log or a request.
var keyShape = regexp.MustCompile(`^[A-Za-z0-9_-]{20,200}$`)

// ValidKeyShape reports whether s may be a key at all.
func ValidKeyShape(s string) bool { return keyShape.MatchString(s) }

// Hint is the end of the key, the only part that comes back to the browser.
func Hint(key string) string { return key[len(key)-4:] }

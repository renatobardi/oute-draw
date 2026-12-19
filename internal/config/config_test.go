package config

import (
	"strings"
	"testing"
)

func loadWith(t *testing.T, secretKey string) (Config, error) {
	t.Helper()
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	t.Setenv("DRAW_SECRET_KEY", secretKey)
	return Load()
}

func TestSecretKeyIsOptionalAndMustBe32Bytes(t *testing.T) {
	if c, err := loadWith(t, ""); err != nil || c.AIKeySecret != nil {
		t.Fatalf("unset: %v, %v", c.AIKeySecret, err)
	}
	if c, err := loadWith(t, strings.Repeat("ab", 32)); err != nil || len(c.AIKeySecret) != 32 {
		t.Fatalf("valid: %d bytes, %v", len(c.AIKeySecret), err)
	}
	for _, bad := range []string{"curta", strings.Repeat("zz", 32), strings.Repeat("ab", 16)} {
		_, err := loadWith(t, bad)
		if err == nil || !strings.Contains(err.Error(), "DRAW_SECRET_KEY") {
			t.Errorf("%q: err = %v, want a DRAW_SECRET_KEY error", bad, err)
		}
		if err != nil && strings.Contains(err.Error(), bad) {
			t.Errorf("the error repeats the secret: %v", err)
		}
	}
}

func TestAIModelMustBeInThePriceTable(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	if c, err := Load(); err != nil || c.AIModel == "" {
		t.Fatalf("default model: %q, %v", c.AIModel, err)
	}
	t.Setenv("DRAW_AI_MODEL", "claude-mystery-9")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_AI_MODEL") {
		t.Fatalf("a model with no price was accepted: %v", err)
	}
	t.Setenv("DRAW_AI_MODEL", "claude-sonnet-5-5")
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
}

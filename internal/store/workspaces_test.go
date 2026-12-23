package store

import (
	"strings"
	"testing"
)

func TestValidSlug(t *testing.T) {
	for _, ok := range []string{"acme", "abc", "a-b", "time-de-produto", "x9z", "0a0", strings.Repeat("a", 40)} {
		if !ValidSlug(ok) {
			t.Errorf("ValidSlug(%q) = false, want true", ok)
		}
	}
	hostile := map[string]string{
		"vazio":                 "",
		"curto":                 "ab",
		"longo":                 strings.Repeat("a", 41),
		"muito longo":           strings.Repeat("a", 1<<16),
		"maiúscula":             "Acme",
		"hífen no início":       "-acme",
		"hífen no fim":          "acme-",
		"sublinhado":            "ac_me",
		"ponto":                 "ac.me",
		"barra":                 "ac/me",
		"sobe diretório":        "../etc",
		"espaço":                "ac me",
		"quebra de linha":       "acme\n",
		"quebra antes":          "\nacme",
		"byte nulo":             "acme\x00",
		"acento":                "ação",
		"letra de outro script": "аcme", // o primeiro "a" é cirílico
		"largura cheia":         "ａcme",
		"emoji":                 "acme🙂",
		"percent-encoding":      "ac%2fme",
		"interrogação":          "acme?x=1",
		"cerquilha":             "acme#x",
		"aspas":                 `ac"me`,
		"sql":                   "a'; drop table users;--",
		"html":                  "<script>",
	}
	for name, slug := range hostile {
		if ValidSlug(slug) {
			t.Errorf("%s: ValidSlug(%q) = true, want false", name, slug)
		}
	}
}

// Every path the app serves at its root is reserved, and so are the names #274 lists.
func TestReservedSlugs(t *testing.T) {
	for _, slug := range []string{"api", "s", "w", "assets", "fonts", "login", "oauth2", "mcp", "admin", "new", "healthz"} {
		if ValidSlug(slug) {
			t.Errorf("ValidSlug(%q) = true, want false: the name is reserved", slug)
		}
	}
	// Reserved names are whole names: one that merely starts with them is free.
	for _, slug := range []string{"api-team", "admins", "newco", "www2"} {
		if !ValidSlug(slug) {
			t.Errorf("ValidSlug(%q) = false, want true", slug)
		}
	}
}

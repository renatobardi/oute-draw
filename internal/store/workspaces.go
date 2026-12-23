package store

import "regexp"

// The shape of a workspace slug, the same one the workspaces table checks: lower-case
// letters, digits and hyphens, 3 to 40 long, no hyphen at either end.
var slugShape = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$`)

// reservedSlugs can never name a workspace: each is, or may become, a path of the app
// itself, and a workspace called "admin" or "login" would also pass for part of it.
var reservedSlugs = map[string]bool{
	"admin": true, "api": true, "app": true, "assets": true, "fonts": true, "healthz": true,
	"login": true, "mcp": true, "new": true, "oauth2": true, "s": true, "static": true,
	"w": true, "www": true,
}

// ValidSlug reports whether slug may name a workspace. It takes the slug as stored: the
// caller lower-cases what a person typed, and anything else that is not plain ASCII is
// refused here rather than folded.
func ValidSlug(slug string) bool {
	return slugShape.MatchString(slug) && !reservedSlugs[slug]
}

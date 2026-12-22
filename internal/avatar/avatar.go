// Package avatar fetches a person's picture from Gravatar or GitHub. The server makes the
// request, to a fixed host, and keeps a copy: the browser never talks to those sites, so
// neither the person's address nor the hash of their e-mail leaves with a page view.
package avatar

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// MaxBytes is the largest picture accepted, sent by the person or fetched.
const MaxBytes = 2 << 20

var (
	// ErrNotFound: the site has no picture for this e-mail or user name.
	ErrNotFound = errors.New("no picture found")
	// ErrUnreachable: the site did not answer, answered with an error, or sent too much.
	ErrUnreachable = errors.New("the picture could not be fetched")
	// ErrBadUser: not a GitHub user name.
	ErrBadUser = errors.New("that is not a GitHub user name")
)

const (
	defaultGravatar = "https://gravatar.com"
	defaultGithub   = "https://github.com"
)

// Where a redirect may lead. GitHub answers /<user>.png with a redirect to its image host.
var redirectHosts = map[string]bool{
	"gravatar.com": true, "www.gravatar.com": true, "secure.gravatar.com": true,
	"github.com": true, "avatars.githubusercontent.com": true,
}

var githubUser = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$`)

// ValidGithubUser reports whether s has the shape of a GitHub user name.
func ValidGithubUser(s string) bool {
	return githubUser.MatchString(s) && !strings.Contains(s, "--")
}

// Fetcher gets pictures. The zero value talks to the real sites.
type Fetcher struct {
	// GravatarBase and GithubBase replace the real sites; only tests set them.
	GravatarBase, GithubBase string
	// Transport replaces the default one; only tests set it.
	Transport http.RoundTripper
}

func (f *Fetcher) client(base string) *http.Client {
	allowed := map[string]bool{}
	if u, err := url.Parse(base); err == nil {
		allowed[u.Host] = true
	}
	return &http.Client{
		Timeout:   10 * time.Second,
		Transport: f.Transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if !allowed[req.URL.Host] && !(req.URL.Scheme == "https" && redirectHosts[req.URL.Host]) {
				return fmt.Errorf("redirect to a host that is not allowed")
			}
			return nil
		},
	}
}

func (f *Fetcher) get(ctx context.Context, base, path string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
	if err != nil {
		return nil, ErrUnreachable
	}
	req.Header.Set("Accept", "image/png, image/jpeg, image/webp")
	req.Header.Set("User-Agent", "avatar-fetch")
	resp, err := f.client(base).Do(req)
	if err != nil {
		return nil, ErrUnreachable
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound:
		return nil, ErrNotFound
	case resp.StatusCode != http.StatusOK:
		return nil, ErrUnreachable
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxBytes+1))
	if err != nil || len(data) > MaxBytes {
		return nil, ErrUnreachable
	}
	return data, nil
}

// Gravatar returns the picture registered for the e-mail, or ErrNotFound.
func (f *Fetcher) Gravatar(ctx context.Context, email string) ([]byte, error) {
	base := f.GravatarBase
	if base == "" {
		base = defaultGravatar
	}
	sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(email))))
	// d=404: no picture is an answer, not a default drawing. r=g: general audience only.
	return f.get(ctx, base, "/avatar/"+hex.EncodeToString(sum[:])+"?s=256&d=404&r=g")
}

// Github returns the picture of a GitHub user, or ErrNotFound.
func (f *Fetcher) Github(ctx context.Context, user string) ([]byte, error) {
	if !ValidGithubUser(user) {
		return nil, ErrBadUser
	}
	base := f.GithubBase
	if base == "" {
		base = defaultGithub
	}
	return f.get(ctx, base, "/"+user+".png?size=256")
}

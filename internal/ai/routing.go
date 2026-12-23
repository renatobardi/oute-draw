package ai

import (
	"errors"
	"regexp"
	"strings"
)

// Routing is what the deployment asks of OpenRouter about who serves a call. OpenRouter
// hands each request to one of several providers of the model, and by default that may be
// one that keeps what it receives and trains on it. The drawing, the prompt and the files a
// person attaches go in the request, so the deployment can narrow the choice.
//
// It applies to every call that goes through OpenRouter, with the house key or with a
// person's own OpenRouter key. The other providers are reached directly and get none of it.
type Routing struct {
	// DenyDataCollection asks for providers that do not collect what they receive
	// (OpenRouter's provider.data_collection = "deny").
	DenyDataCollection bool
	// ZeroRetention asks for zero-data-retention endpoints only (provider.zdr = true).
	ZeroRetention bool
	// Only, when not empty, is the list of provider slugs that may serve (provider.only).
	Only []string
}

type providerOption struct {
	DataCollection string   `json:"data_collection,omitempty"`
	ZDR            bool     `json:"zdr,omitempty"`
	Only           []string `json:"only,omitempty"`
}

// option is the field of the request; nil when nothing was asked, so the request goes as
// it always did.
func (r Routing) option() *providerOption {
	if !r.DenyDataCollection && !r.ZeroRetention && len(r.Only) == 0 {
		return nil
	}
	o := &providerOption{ZDR: r.ZeroRetention, Only: r.Only}
	if r.DenyDataCollection {
		o.DataCollection = "deny"
	}
	return o
}

var providerSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9._/-]{0,63}$`)

// ParseRouting reads the three settings as the environment gives them: the data policy
// ("", "allow", "deny" or "zdr"; zdr asks for both) and a comma-separated list of provider
// slugs. Anything else is an error, so a typing slip does not pass for "no restriction".
func ParseRouting(policy, only string) (Routing, error) {
	var r Routing
	switch strings.ToLower(strings.TrimSpace(policy)) {
	case "", "allow":
	case "deny":
		r.DenyDataCollection = true
	case "zdr":
		r.DenyDataCollection, r.ZeroRetention = true, true
	default:
		return r, errors.New("must be allow, deny or zdr")
	}
	for _, slug := range strings.Split(only, ",") {
		slug = strings.ToLower(strings.TrimSpace(slug))
		if slug == "" {
			continue
		}
		if !providerSlug.MatchString(slug) {
			return r, errors.New("has a provider that is not a slug: " + slug)
		}
		r.Only = append(r.Only, slug)
	}
	if len(r.Only) > 20 {
		return r, errors.New("lists more than 20 providers")
	}
	return r, nil
}

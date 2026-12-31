package server

import (
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/store"
)

// Connecting by OAuth (#366): what the MCP authorization spec asks of a server, so that a
// client that knows only the address of /mcp can find where to send the person, register
// itself, and come back with a token. The person says yes on a screen behind the login
// (/oauth/authorize, served by the web app); what is issued is a row of api_tokens, so the
// agents' gate, the role ceiling, the revocation and the trail are the ones of a pasted token.
//
// Three of these routes answer without a login, and the login proxy lets them through
// (deploy/compose.yaml): the two documents under /.well-known/ and /api/public/oauth/. A
// client is public: it has no secret, and PKCE proves that who trades the code is who asked.

const (
	oauthCodeTTL   = 2 * time.Minute
	oauthAccessTTL = time.Hour
	// oauthLife is how long a connection lasts without being renewed; each renewal starts it again.
	oauthLife = 90 * 24 * time.Hour

	// maxOAuthBody holds a registration with ten addresses of 2,000 characters.
	maxOAuthBody = 32 << 10
	// maxOAuthClients bounds the registrations kept at all: each costs a row and no login.
	maxOAuthClients = 5000
	// A client nobody approved leaves after a day; one whose connections are all gone, after a month.
	OAuthUnapproved = 24 * time.Hour
	// oauthGrace is how long a new client keeps its place when the list is full: the
	// time a person has to say yes.
	oauthGrace = 15 * time.Minute
	OAuthIdle  = 30 * 24 * time.Hour

	maxRedirectURIs = 10
	maxRedirectURI  = 2000
	maxClientName   = 100
	maxOAuthState   = 2000

	oauthAuthorizePath = "/oauth/authorize"
	oauthPublicPrefix  = "/api/public/oauth/"
	oauthMetaPrefix    = "/.well-known/oauth-"
)

// oauthScopes are the scopes of a token, in the order the screens show them.
var oauthScopes = []string{scopeRead, scopeWrite, scopeComment, scopeDelete}

// origin is the address the app is opened at. Without DRAW_PUBLIC_URL (development and the
// tests) it is the one the request came to, when that is a plain host.
func (s *Server) origin(r *http.Request) string {
	if s.cfg.PublicURL != "" {
		return s.cfg.PublicURL
	}
	if !plainHost.MatchString(r.Host) {
		return ""
	}
	if r.TLS != nil {
		return "https://" + r.Host
	}
	return "http://" + r.Host
}

var plainHost = regexp.MustCompile(`^[A-Za-z0-9.-]+(:[0-9]+)?$|^\[[0-9A-Fa-f:]+\](:[0-9]+)?$`)

// challenge is the WWW-Authenticate of a 401 of the agents' door. It names the document
// that tells a client where to get a token; invalid says a token came and does not serve.
func (s *Server) challenge(r *http.Request, invalid bool) string {
	c := `Bearer realm="oute-draw"`
	if invalid {
		c += `, error="invalid_token"`
	}
	if base := s.origin(r); base != "" {
		c += `, resource_metadata="` + base + oauthMetaPrefix + `protected-resource"`
	}
	return c
}

func (s *Server) oauthRoutes(mux *http.ServeMux, account func(string, userHandler)) {
	mux.HandleFunc("GET "+oauthMetaPrefix+"protected-resource", s.handleResourceMeta)
	// The same document where a client that follows RFC 9728 to the letter looks for it.
	mux.HandleFunc("GET "+oauthMetaPrefix+"protected-resource/mcp", s.handleResourceMeta)
	mux.HandleFunc("GET "+oauthMetaPrefix+"authorization-server", s.handleAuthServerMeta)
	mux.HandleFunc("POST "+oauthPublicPrefix+"register", s.handleOAuthRegister)
	mux.HandleFunc("POST "+oauthPublicPrefix+"token", s.handleOAuthToken)
	mux.HandleFunc("POST "+oauthPublicPrefix+"revoke", s.handleOAuthRevoke)
	account("GET /api/oauth/request", s.handleOAuthRequest)
	account("POST /api/oauth/consent", s.handleOAuthConsent)
}

// ---------------------------------------------------------------- discovery

func (s *Server) handleResourceMeta(w http.ResponseWriter, r *http.Request) {
	base := s.origin(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"resource":                 base + "/mcp",
		"authorization_servers":    []string{base},
		"scopes_supported":         oauthScopes,
		"bearer_methods_supported": []string{"header"},
		"resource_name":            "Draw",
	})
}

func (s *Server) handleAuthServerMeta(w http.ResponseWriter, r *http.Request) {
	base := s.origin(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"issuer":                                         base,
		"authorization_endpoint":                         base + oauthAuthorizePath,
		"token_endpoint":                                 base + oauthPublicPrefix + "token",
		"registration_endpoint":                          base + oauthPublicPrefix + "register",
		"revocation_endpoint":                            base + oauthPublicPrefix + "revoke",
		"response_types_supported":                       []string{"code"},
		"grant_types_supported":                          []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported":               []string{"S256"},
		"token_endpoint_auth_methods_supported":          []string{"none"},
		"revocation_endpoint_auth_methods_supported":     []string{"none"},
		"scopes_supported":                               oauthScopes,
		"authorization_response_iss_parameter_supported": true,
	})
}

// oauthError is an answer in the shape RFC 6749 gives its errors.
func oauthError(w http.ResponseWriter, status int, code, text string) {
	writeJSON(w, status, map[string]string{"error": code, "error_description": text})
}

// ---------------------------------------------------------------- registration

// cleanClientName is the name a client gave itself, as it is kept: one line of visible
// text. It is shown to the person who decides, so nothing in it may hide or reorder what
// the screen says around it.
func cleanClientName(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		switch {
		case unicode.IsSpace(r):
			b.WriteRune(' ')
		case unicode.IsControl(r), unicode.Is(unicode.Cf, r), unicode.Is(unicode.Co, r), r == unicode.ReplacementChar:
		default:
			b.WriteRune(r)
		}
	}
	name := strings.Join(strings.Fields(b.String()), " ")
	if r := []rune(name); len(r) > maxClientName {
		name = strings.TrimSpace(string(r[:maxClientName]))
	}
	if name == "" {
		return "Cliente sem nome"
	}
	return name
}

// Schemes a redirect address never has: they run or read something in the browser of the
// person, or are not where a client waits for an answer.
var badRedirectScheme = map[string]bool{
	"javascript": true, "data": true, "vbscript": true, "file": true, "blob": true, "about": true,
	"ws": true, "wss": true, "ftp": true, "mailto": true, "tel": true, "sms": true, "view-source": true,
	"chrome": true, "chrome-extension": true, "moz-extension": true, "resource": true, "intent": true,
}

var urlScheme = regexp.MustCompile(`^[a-z][a-z0-9+.-]*$`)

func loopback(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

// redirectHost is a host, with or without a port, as it may be in a redirect address: a
// name or an IPv4 in plain ASCII, or an IPv6 without a zone. It is matched after url.Parse,
// which turns "%D0%B0" back into a letter that reads like "a" on the consent screen. A name
// in another script is registered in its "xn--" form.
var redirectHost = regexp.MustCompile(`^([A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]*)?$`)

// validRedirect reports whether an address may be registered: https, http on this machine
// only, or the private scheme of an installed app. No fragment, no user, nothing odd.
func validRedirect(raw string) bool {
	if raw == "" || len(raw) > maxRedirectURI || strings.ContainsFunc(raw, func(r rune) bool { return r <= ' ' || r == 0x7f || r > unicode.MaxASCII }) {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Fragment != "" || strings.Contains(raw, "#") || u.User != nil || u.Opaque != "" || (u.Host != "" && !redirectHost.MatchString(u.Host)) {
		return false
	}
	switch u.Scheme {
	case "https":
		return u.Hostname() != ""
	case "http":
		return loopback(u.Hostname())
	default:
		return urlScheme.MatchString(u.Scheme) && !badRedirectScheme[u.Scheme]
	}
}

// sameRedirect compares the address of a request with a registered one: equal to the
// letter. On this machine the port is the exception: an installed app listens on whichever
// is free at the time (RFC 8252, 7.3).
func sameRedirect(registered, got string) bool {
	if registered == got {
		return true
	}
	a, errA := url.Parse(registered)
	b, errB := url.Parse(got)
	if errA != nil || errB != nil || a.Scheme != "http" || b.Scheme != "http" || !loopback(a.Hostname()) || a.Hostname() != b.Hostname() || b.User != nil {
		return false
	}
	a.Host, b.Host = a.Hostname(), b.Hostname()
	return a.String() == b.String()
}

// allowRegisterSite is a second count for IPv6, by /48: a site holds 65,536 of the /64
// that clientIP counts by.
func (s *Server) allowRegisterSite(r *http.Request) bool {
	addr := s.sourceIP(r)
	if !addr.Is6() {
		return true
	}
	site, err := addr.Prefix(48)
	return err != nil || s.oauthRegisterSiteLimit.allow(site.String())
}

func (s *Server) handleOAuthRegister(w http.ResponseWriter, r *http.Request) {
	if !s.oauthRegisterLimit.allow(s.clientIP(r)) || !s.allowRegisterSite(r) {
		unread(w, r)
		tooMany429(w, time.Minute)
		return
	}
	var body struct {
		Name         string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
		GrantTypes   []string `json:"grant_types"`
	}
	if !readQuickJSON(w, r, &body, maxOAuthBody) {
		return
	}
	if len(body.RedirectURIs) == 0 || len(body.RedirectURIs) > maxRedirectURIs {
		oauthError(w, http.StatusBadRequest, "invalid_redirect_uri", "redirect_uris takes from 1 to 10 addresses")
		return
	}
	for _, uri := range body.RedirectURIs {
		if !validRedirect(uri) {
			oauthError(w, http.StatusBadRequest, "invalid_redirect_uri", "a redirect address is https, http on localhost, or the private scheme of an app, without a fragment")
			return
		}
	}
	for _, g := range body.GrantTypes {
		if g != "authorization_code" && g != "refresh_token" {
			oauthError(w, http.StatusBadRequest, "invalid_client_metadata", "only authorization_code and refresh_token are offered")
			return
		}
	}
	slices.Sort(body.RedirectURIs)
	c, err := s.store.RegisterClient(r.Context(), cleanClientName(body.Name), slices.Compact(body.RedirectURIs), maxOAuthClients, oauthGrace)
	if errors.Is(err, store.ErrTooMany) {
		s.log.Warn("oauth: the list of registered clients is full")
		// Room opens when the oldest client that nobody approved has had its time.
		w.Header().Set("Retry-After", strconv.Itoa(int(oauthGrace/time.Second)))
		oauthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "no room for another client now")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Whatever the client asked for, this is what it got: no secret, and these two grants.
	writeJSON(w, http.StatusCreated, map[string]any{
		"client_id":                  c.ID,
		"client_id_issued_at":        c.CreatedAt.Unix(),
		"client_name":                c.Name,
		"redirect_uris":              c.RedirectURIs,
		"token_endpoint_auth_method": "none",
		"grant_types":                []string{"authorization_code", "refresh_token"},
		"response_types":             []string{"code"},
	})
}

// ---------------------------------------------------------------- the person's yes

// authRequest is what a client puts in the address of /oauth/authorize.
type authRequest struct {
	ClientID     string `json:"client_id"`
	RedirectURI  string `json:"redirect_uri"`
	ResponseType string `json:"response_type"`
	State        string `json:"state"`
	Challenge    string `json:"code_challenge"`
	Method       string `json:"code_challenge_method"`
	Scope        string `json:"scope"`
	Resource     string `json:"resource"`
}

func authRequestOf(q url.Values) authRequest {
	return authRequest{
		ClientID: q.Get("client_id"), RedirectURI: q.Get("redirect_uri"), ResponseType: q.Get("response_type"),
		State: q.Get("state"), Challenge: q.Get("code_challenge"), Method: q.Get("code_challenge_method"),
		Scope: q.Get("scope"), Resource: q.Get("resource"),
	}
}

// authProblem is why a request for authorization is not taken. One that cannot name a
// registered client and address is told to the person only: nothing is sent anywhere.
type authProblem struct {
	code, text string
	// back: the client is told, at its own address.
	back bool
}

// A PKCE challenge and its verifier are 43 to 128 characters of this alphabet (RFC 7636).
var pkceValue = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)

// checkAuth reads a request: the client, the address the answer goes to, and the scopes asked for.
func (s *Server) checkAuth(r *http.Request, q authRequest) (store.OAuthClient, string, []string, *authProblem) {
	c, err := s.store.Client(r.Context(), q.ClientID)
	if errors.Is(err, store.ErrNotFound) {
		return c, "", nil, &authProblem{code: "invalid_client", text: "this client is not registered here"}
	}
	if err != nil {
		s.log.Error("oauth: client lookup", "err", err)
		return c, "", nil, &authProblem{code: "server_error", text: "internal error"}
	}
	redirect := q.RedirectURI
	if redirect == "" && len(c.RedirectURIs) == 1 {
		redirect = c.RedirectURIs[0]
	}
	if !validRedirect(redirect) || !slices.ContainsFunc(c.RedirectURIs, func(reg string) bool { return sameRedirect(reg, redirect) }) {
		return c, "", nil, &authProblem{code: "invalid_request", text: "the redirect address is not one this client registered"}
	}
	back := func(code, text string) (store.OAuthClient, string, []string, *authProblem) {
		return c, redirect, nil, &authProblem{code: code, text: text, back: true}
	}
	switch {
	case len(q.State) > maxOAuthState:
		return c, "", nil, &authProblem{code: "invalid_request", text: "state is too long"}
	case q.ResponseType != "code":
		return back("unsupported_response_type", "only response_type=code is offered")
	case q.Method != "S256" || !pkceValue.MatchString(q.Challenge):
		return back("invalid_request", "a code_challenge with code_challenge_method=S256 is required")
	case q.Resource != "" && !s.ourResource(r, q.Resource):
		return back("invalid_target", "resource is not this server")
	}
	// A scope this server does not have is left out; asking for none asks for all.
	var scopes []string
	for _, sc := range oauthScopes {
		if q.Scope == "" || slices.Contains(strings.Fields(q.Scope), sc) {
			scopes = append(scopes, sc)
		}
	}
	if len(scopes) == 0 {
		return back("invalid_scope", "none of the scopes asked for is offered")
	}
	return c, redirect, scopes, nil
}

// ourResource reports whether a client means this server: its address, or that of /mcp.
func (s *Server) ourResource(r *http.Request, resource string) bool {
	base := s.origin(r)
	got := strings.TrimRight(resource, "/")
	return base != "" && (got == base || got == base+"/mcp")
}

// redirectWith is the address of the client with the answer in its query.
func redirectWith(redirect string, params map[string]string) string {
	u, err := url.Parse(redirect)
	if err != nil {
		return ""
	}
	q := u.Query()
	for k, v := range params {
		if v != "" {
			q.Set(k, v)
		}
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// refuseAuth answers a request that is not taken: with the address to go back to when the
// client is to be told, and with none when it is only for the person to read.
func (s *Server) refuseAuth(w http.ResponseWriter, r *http.Request, q authRequest, redirect string, p *authProblem) {
	body := map[string]string{"error": p.text, "code": p.code}
	if p.back {
		body["redirect"] = redirectWith(redirect, map[string]string{"error": p.code, "error_description": p.text, "state": q.State, "iss": s.origin(r)})
	}
	writeJSON(w, http.StatusBadRequest, body)
}

// workspaceChoice is one workspace the person may connect the client to.
type workspaceChoice struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
	Role string `json:"role"`
	// Scopes are the ones asked for that the person's role there allows.
	Scopes []string `json:"scopes"`
}

// handleOAuthRequest tells the consent screen what is being asked: by whom, where the
// answer goes, and what the person can give.
func (s *Server) handleOAuthRequest(w http.ResponseWriter, r *http.Request, u store.User) {
	q := authRequestOf(r.URL.Query())
	c, redirect, scopes, p := s.checkAuth(r, q)
	if p != nil {
		s.refuseAuth(w, r, q, redirect, p)
		return
	}
	spaces, err := s.store.WorkspacesOf(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	choices := []workspaceChoice{}
	for _, ws := range spaces {
		if ws.Status != "active" {
			continue
		}
		allowed := []string{}
		for _, sc := range scopes {
			if roleRank[ws.Role] >= roleRank[scopeRole[sc]] {
				allowed = append(allowed, sc)
			}
		}
		choices = append(choices, workspaceChoice{Slug: ws.Slug, Name: ws.Name, Role: ws.Role, Scopes: allowed})
	}
	to, _ := url.Parse(redirect)
	// On the web the host says where the answer goes. The scheme of an app does not: some
	// hand the address to a browser, and it may be in the host, the path or the query. The
	// person reads all of it, written as it will be sent: the answer's query is rebuilt, and
	// a pair that cannot be read is left out.
	where := to.Host
	if to.Scheme != "https" && to.Scheme != "http" {
		where = redirectWith(redirect, nil)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"client":     map[string]string{"name": c.Name},
		"redirectTo": where,
		"scopes":     scopes,
		"workspaces": choices,
		"days":       int(oauthLife / (24 * time.Hour)),
	})
}

// handleOAuthConsent is the person's answer. A yes makes the code the client trades for
// the connection; a no tells the client so. Either way the screen gets the address to go to.
func (s *Server) handleOAuthConsent(w http.ResponseWriter, r *http.Request, u store.User) {
	note := noteOf(r)
	note.nothing = true
	if !s.oauthConsentLimit.allow(u.ID) {
		unread(w, r)
		tooMany429(w, time.Minute)
		return
	}
	var body struct {
		authRequest
		Allow     bool     `json:"allow"`
		Workspace string   `json:"workspace"`
		Scopes    []string `json:"scopes"`
	}
	if !readJSONMax(w, r, &body, maxOAuthBody) {
		return
	}
	q := body.authRequest
	c, redirect, asked, p := s.checkAuth(r, q)
	if p != nil {
		s.refuseAuth(w, r, q, redirect, p)
		return
	}
	iss := s.origin(r)
	if !body.Allow {
		writeJSON(w, http.StatusOK, map[string]string{"redirect": redirectWith(redirect, map[string]string{
			"error": "access_denied", "error_description": "the person did not authorize the connection", "state": q.State, "iss": iss})})
		return
	}
	ws, _, err := s.workspaceNow(r.Context(), body.Workspace, true)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.roleIn(r.Context(), ws.ID, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Not a member, and no such workspace, read the same.
	if role == "" || ws.Status == "deleting" {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if ws.Status != "active" {
		writeError(w, http.StatusForbidden, suspendedMessage)
		return
	}
	slices.Sort(body.Scopes)
	scopes := slices.Compact(body.Scopes)
	if len(scopes) == 0 {
		writeError(w, http.StatusBadRequest, "choose at least one scope")
		return
	}
	for _, sc := range scopes {
		if !slices.Contains(asked, sc) {
			writeError(w, http.StatusBadRequest, "a scope the client did not ask for")
			return
		}
		if roleRank[role] < roleRank[scopeRole[sc]] {
			writeError(w, http.StatusForbidden, "your role does not allow this scope")
			return
		}
	}
	code, err := s.store.CreateCode(store.WithWorkspace(r.Context(), ws.ID), c.ID, u.ID, scopes, redirect, q.Challenge, oauthCodeTTL)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	note.nothing, note.target, note.spaces = false, c.ID, []string{ws.ID}
	note.detail = map[string]any{"scopes": scopes}
	writeJSON(w, http.StatusOK, map[string]string{"redirect": redirectWith(redirect, map[string]string{"code": code, "state": q.State, "iss": iss})})
}

// ---------------------------------------------------------------- tokens

// oauthForm reads the small form of a request without a login. Each field comes once (RFC 6749, 3.2).
func oauthForm(w http.ResponseWriter, r *http.Request) (url.Values, bool) {
	if declaredTooLarge(w, r, maxOAuthBody, "body too large") {
		return nil, false
	}
	rc := http.NewResponseController(w)
	if rc.SetReadDeadline(time.Now().Add(bodyTime)) == nil {
		defer rc.SetReadDeadline(time.Now().Add(requestTime)) //nolint:errcheck
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxOAuthBody)
	if ct, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";"); !strings.EqualFold(strings.TrimSpace(ct), "application/x-www-form-urlencoded") {
		oauthError(w, http.StatusBadRequest, "invalid_request", "the body is a form (application/x-www-form-urlencoded)")
		return nil, false
	}
	if err := r.ParseForm(); err != nil {
		oauthError(w, http.StatusBadRequest, "invalid_request", "the form could not be read")
		return nil, false
	}
	for _, v := range r.PostForm {
		if len(v) != 1 {
			oauthError(w, http.StatusBadRequest, "invalid_request", "a field came more than once")
			return nil, false
		}
	}
	return r.PostForm, true
}

func (s *Server) handleOAuthToken(w http.ResponseWriter, r *http.Request) {
	form, ok := oauthForm(w, r)
	if !ok {
		return
	}
	if res := form.Get("resource"); res != "" && !s.ourResource(r, res) {
		oauthError(w, http.StatusBadRequest, "invalid_target", "resource is not this server")
		return
	}
	var (
		g   store.OAuthGrant
		err error
	)
	switch form.Get("grant_type") {
	case "authorization_code":
		if !pkceValue.MatchString(form.Get("code_verifier")) {
			oauthError(w, http.StatusBadRequest, "invalid_request", "code_verifier is required")
			return
		}
		g, err = s.store.RedeemCode(r.Context(), form.Get("code"), form.Get("client_id"), form.Get("redirect_uri"), form.Get("code_verifier"), oauthAccessTTL, oauthLife)
	case "refresh_token":
		g, err = s.store.RefreshGrant(r.Context(), form.Get("refresh_token"), form.Get("client_id"), oauthAccessTTL, oauthLife)
	default:
		oauthError(w, http.StatusBadRequest, "unsupported_grant_type", "only authorization_code and refresh_token are offered")
		return
	}
	var no *store.ErrGrant
	if errors.As(err, &no) {
		// The reason is for whoever runs the server; the client learns only that it got nothing.
		s.log.Info("oauth: grant refused", "grant", form.Get("grant_type"), "why", no.Why)
		oauthError(w, http.StatusBadRequest, "invalid_grant", "the code or the refresh token is not valid")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token":  g.Access,
		"token_type":    "Bearer",
		"expires_in":    int(time.Until(g.AccessExpires).Round(time.Second) / time.Second),
		"refresh_token": g.Refresh,
		"scope":         strings.Join(g.Scopes, " "),
	})
}

// handleOAuthRevoke ends the connection of the token a client hands back (RFC 7009). The
// answer is the same whether there was one or not.
func (s *Server) handleOAuthRevoke(w http.ResponseWriter, r *http.Request) {
	form, ok := oauthForm(w, r)
	if !ok {
		return
	}
	if err := s.store.RevokeGrant(r.Context(), form.Get("token"), form.Get("client_id")); err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
}

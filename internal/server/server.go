// Package server is the HTTP surface: the JSON API, the collaboration socket and
// the embedded web app.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/avatar"
	"github.com/renatobardi/oute-draw/internal/config"
	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/hub"
	"github.com/renatobardi/oute-draw/internal/lru"
	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/store"
	"github.com/renatobardi/oute-draw/internal/svgicon"
	"github.com/renatobardi/oute-draw/web"
	"golang.org/x/sync/singleflight"
)

type Server struct {
	cfg   config.Config
	store *store.Store
	hub   *hub.Hub
	web   fs.FS
	log   *slog.Logger
	// http is the client for outbound calls (the AI provider).
	http *http.Client
	// ai is the one door to the AI provider (OpenRouter): keys, credit and cost (ai.go).
	ai *ai.Service
	// dsl and agentLimit serve the agents' door (agent_*.go).
	dsl        *dsl.Engine
	agentLimit *limiter
	// agentSpaceLimit paces the agents of one workspace, whoever their tokens belong to.
	agentSpaceLimit *limiter
	// spaceLimit paces the creation of workspaces by one account (auth.go).
	spaceLimit *limiter
	// spaceIPLimit does the same for one address, whatever the accounts (auth.go).
	spaceIPLimit *limiter
	// oauthRegisterLimit paces the clients one address registers; oauthConsentLimit, the
	// answers of one person at the consent screen (oauth.go).
	oauthRegisterLimit *limiter
	// oauthRegisterSiteLimit counts the same registrations by IPv6 /48.
	oauthRegisterSiteLimit *limiter
	oauthConsentLimit      *limiter
	// iconLimit paces the SVG files one person sends to be painted (icons.go).
	iconLimit *limiter
	// inviteLimit paces the invitations of one workspace; acceptLimit, the attempts of one
	// account to read or use an invitation (invites.go).
	inviteLimit *limiter
	// aiLimit paces the calls of one person to the model (ai.go).
	aiLimit     *limiter
	acceptLimit *limiter
	// unprovedLog paces the warning about an identity without the proxy's proof (auth.go).
	unprovedLog *limiter
	// embedLimit and embedSlot serve the public picture of a drawing (embeds.go).
	embedLimit *limiter
	embedSlot  chan struct{}
	embedPics  *lru.Cache[string]
	// embedTooBig remembers the drawings that do not fit an embed, so asking again for one
	// does not take a slot to find out again.
	embedTooBig *lru.Cache[string]
	// mentionMail counts the e-mails a person's mentions send (mentions.go).
	mentionMail *limiter
	// csp counts the reports of the content policy (csp_report.go).
	csp         *cspReports
	embedFlight singleflight.Group
	embedDrawn  atomic.Int64
	// painter turns an uploaded SVG icon into a PNG (icons.go).
	painter *svgicon.Painter
	// pictures paints a drawing as a PNG, for the agents that look at what they made (agent_ops.go).
	pictures *raster.Painter
	// avatars fetches a person's picture from Gravatar or GitHub (profile.go).
	avatars *avatar.Fetcher

	// send delivers one mention e-mail; mailKick wakes the mailer (mentions.go).
	send     func(context.Context, mailer.Message) error
	mailKick chan struct{}
	// checkDSL reads one answer of the model; nil means the language engine (a test swaps it).
	checkDSL func(ctx context.Context, code string) (dsl.Checked, error)
	// addMentions saves the mentions of a comment; nil means the store (a test swaps it to fail).
	addMentions func(ctx context.Context, sceneID, commentID string, authorID *string, ids []string, body string, email bool) ([]store.Mention, error)

	// oldProofs is until when a password proof of before #291, which has no expiry, is
	// still taken (auth.go).
	oldProofs time.Time

	// first is the workspace of everything from before workspaces: what an address that
	// names no workspace means.
	first string
	// routes are the patterns registered with a workspace in the address, for the test
	// that walks every one of them with somebody from another workspace.
	routes []string
	// personal are the patterns of the routes of the person, which name no workspace.
	personal []string
	// platform are the patterns of the routes of the platform's admins (platform.go).
	platform []string

	// Exports (export.go): how often, how many at once, which are running, and the reader of
	// the drawings' documents.
	exportLimit *limiter
	exportSlot  chan struct{}
	exporting   *running
	docs        *dsl.Engine
	// documentTurns says when an agent may have a document converted.
	documentTurns *documentTurns

	// The limits of the routes without a login and of the live connection (limits.go).
	lim        limits
	publicIP   *limiter
	publicLink *limiter
	heavySlot  chan struct{}
	live       *conns
	// unlockIP and unlockLink count the tries at a link password; unlockSlot bounds how
	// many are checked at once, and unlockChecks counts the checks made.
	unlockIP     *attempts
	unlockLink   *attempts
	unlockSlot   chan struct{}
	unlockChecks atomic.Int64

	usersMu sync.Mutex
	users   map[string]cachedUser
	// forgets counts the calls of forgetUsers: what was read from the database before one is
	// not remembered after it.
	forgets uint64
	// roles and spaces are what member() read about memberships and workspaces (auth.go).
	roles  map[string]cachedRole
	spaces map[string]cachedSpace
	// accepted is the version of the terms each person is known to have accepted (legal.go).
	accepted map[string]string

	// names are the names of each workspace's members, as guest names are compared with them (guests.go).
	namesMu sync.Mutex
	names   map[string]memberNames // by workspace

	// access is what the access log already has of this hour (access.go).
	access accessSeen
}

type cachedUser struct {
	user    store.User
	expires time.Time
}

// New takes the store inside the first workspace (store.In): that is the workspace an
// address without one means. The server itself keeps the store outside any workspace, and
// each request puts its own in the context once the door has let it in. A path that
// forgets to do so reaches no row.
func New(cfg config.Config, st *store.Store, app fs.FS, log *slog.Logger) *Server {
	first := ""
	if st != nil { // a test of the routes that need no database has none
		first = st.Workspace()
		st = st.In("").WithSecret(cfg.Secret)
	}
	client := &http.Client{Timeout: 90 * time.Second}
	var box *ai.Box
	if len(cfg.AIKeySecret) == 32 {
		box, _ = ai.NewBox(cfg.AIKeySecret) // 32 bytes is always a valid AES-256 key
	}
	s := &Server{
		cfg: cfg, store: st, hub: hub.New(), web: app, log: log,
		http:  client,
		ai:    ai.New(ai.Config{PlatformKey: cfg.OpenRouterAPIKey, Model: cfg.AIModel, VisionModel: cfg.AIVisionModel, Routing: cfg.AIRouting, DailyLimitMicro: cfg.AIDailyLimitMicro, Box: box, HTTP: client}, st, log),
		users: map[string]cachedUser{}, roles: map[string]cachedRole{}, spaces: map[string]cachedSpace{},
		accepted: map[string]string{},
		first:    first,

		dsl:                    dsl.New(web.AgentScript(), dsl.DefaultSlots, dsl.DefaultTimeout),
		agentLimit:             newLimiter(agentPerMinute, agentBurst),
		agentSpaceLimit:        newLimiter(agentSpacePerMinute, agentSpaceBurst),
		spaceLimit:             newLimiter(workspacesPerMinute, workspacesBurst),
		spaceIPLimit:           newHourlyLimiter(workspacesPerIPHour, workspacesPerIPBurst),
		iconLimit:              newLimiter(iconsPerMinute, iconsBurst),
		oauthRegisterLimit:     newHourlyLimiter(30, 10),
		oauthRegisterSiteLimit: newHourlyLimiter(90, 30),
		oauthConsentLimit:      newLimiter(20, 10),
		inviteLimit:            newLimiter(invitesPerMinute, invitesBurst),
		aiLimit:                newLimiter(aiPerMinute, aiBurst),
		acceptLimit:            newLimiter(6, 12),
		unprovedLog:            newLimiter(1, 1),
		embedLimit:             newLimiter(embedPerMinute, embedBurst),
		embedSlot:              make(chan struct{}, embedSlots),
		embedPics:              lru.New[string](embedCacheBytes),
		embedTooBig:            lru.New[string](embedRefusedBytes),
		mentionMail:            newLimiter(1, mentionMailBurst),
		painter:                svgicon.NewPainter(),
		pictures:               raster.NewPainter(),
		avatars:                &avatar.Fetcher{},
		mailKick:               make(chan struct{}, 1),
		exportLimit:            newHourlyLimiter(exportsPerHour, exportsBurst),
		exportSlot:             make(chan struct{}, exportSlots),
		exporting:              newRunning(),
		docs:                   dsl.New(web.DocumentScript(), exportSlots, documentTimeout),
		documentTurns:          newDocumentTurns(),
	}
	s.csp = newCSPReports(log)
	s.setLimits(defaultLimits())
	if st != nil {
		s.oldProofs = oldProofsUntil(st, log)
	}
	s.send = func(ctx context.Context, m mailer.Message) error { return mailer.Send(ctx, s.cfg.SMTP, m) }
	return s
}

// setLimits puts the limits in force; a test calls it again with smaller numbers.
func (s *Server) setLimits(l limits) {
	s.lim = l
	s.publicIP = newLimiter(l.publicIPPerMinute, l.publicIPBurst)
	s.publicLink = newLimiter(l.publicLinkPerMinute, l.publicLinkBurst)
	s.heavySlot = make(chan struct{}, l.heavySlots)
	s.live = newConns()
	// An address has 5 free tries and then waits 2 s, 4 s, 8 s... up to 15 minutes. A link
	// has 20 and waits at most a minute, so guessing from many addresses is slowed down
	// without the link staying shut for long to whoever knows the password.
	s.unlockIP = newAttempts(5, 2*time.Second, 15*time.Minute, 30*time.Minute)
	s.unlockLink = newAttempts(20, time.Second, time.Minute, 30*time.Minute)
	s.unlockSlot = make(chan struct{}, l.unlockSlots)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := s.store.Ping(r.Context()); err != nil {
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		_, _ = io.WriteString(w, "ok")
	})

	// Workspace API: every route needs a signed-in user.
	// Each route exists twice: with the workspace in the address (/api/w/{workspace}/…),
	// and as it was before workspaces, which means the first workspace.
	s.routes, s.personal, s.platform = nil, nil, nil
	u := func(pattern string, role string, h userHandler) {
		h = s.audited(pattern, h)
		mux.HandleFunc(pattern, s.withUser(role, h))
		named := inWorkspace(pattern)
		mux.HandleFunc(named, s.withUser(role, h))
		s.routes = append(s.routes, named)
	}
	// What is of the person, not of a workspace.
	account := func(pattern string, h userHandler) {
		mux.HandleFunc(pattern, s.withAccount(s.audited(pattern, h)))
		s.personal = append(s.personal, pattern)
	}
	platform := func(pattern string, h userHandler) {
		mux.HandleFunc(pattern, s.withPlatformAdmin(h))
		s.platform = append(s.platform, pattern)
	}
	platform("GET /api/admin/workspaces", s.handlePlatformWorkspaces)
	platform("POST /api/admin/workspaces/{id}/suspend", s.platformAct(store.PlatformSuspend))
	platform("POST /api/admin/workspaces/{id}/reactivate", s.platformAct(store.PlatformReactivate))
	platform("POST /api/admin/workspaces/{id}/delete", s.platformAct(store.PlatformDelete))
	account("GET /api/me", s.handleMe)
	account("POST /api/legal/accept", s.handleAccept)
	account("POST /api/workspaces", s.handleCreateWorkspace)
	account("POST /api/workspaces/{slug}/keep", s.handleKeepWorkspace)
	account("DELETE /api/account", s.handleDeleteAccount)
	account("GET /api/account/export", s.handleExportAccount)
	account("POST /api/invites/accept", s.handleAcceptInvite)
	account("POST /api/invites/preview", s.handlePreviewInvite)
	u("GET /api/users", "viewer", s.handleListUsers)
	u("PATCH /api/users/{id}", "admin", s.handleSetUserRole)
	u("DELETE /api/users/{id}", "admin", s.handleRemoveMember)
	u("POST /api/leave", "viewer", s.handleLeave)
	u("GET /api/usage", "viewer", s.handleUsage)
	u("GET /api/audit", "admin", s.handleAudit)
	u("PATCH /api/workspace", "owner", s.handleRenameWorkspace)
	u("DELETE /api/workspace", "owner", s.handleDeleteWorkspace)
	u("GET /api/workspace/export", "owner", s.handleExportWorkspace)
	u("GET /api/invites", "admin", s.handleListInvites)
	u("POST /api/invites", "admin", s.handleCreateInvite)
	u("DELETE /api/invites/{id}", "admin", s.handleDeleteInvite)
	u("GET /api/users/{id}/avatar", "viewer", s.handleUserAvatar)
	account("GET /api/profile", s.handleGetProfile)
	account("PUT /api/profile", s.handlePutProfile)
	account("PUT /api/profile/avatar", s.handlePutAvatar)
	account("POST /api/profile/avatar", s.handleUploadAvatar)
	u("GET /api/notifications", "viewer", s.handleNotifications)
	u("POST /api/notifications/read", "viewer", s.handleMarkRead)
	u("GET /api/notification-prefs", "viewer", s.handleGetPrefs)
	u("PUT /api/notification-prefs", "viewer", s.handlePutPrefs)
	u("GET /api/library", "viewer", s.handleGetLibrary)
	u("PUT /api/library", "viewer", s.handlePutLibrary)

	u("GET /api/team-style", "viewer", s.handleGetTeamStyle)
	u("PUT /api/team-style", "admin", s.handlePutTeamStyle)
	u("GET /api/team-styles", "viewer", s.handleListTeamStyles)
	u("POST /api/team-styles", "admin", s.handleCreateTeamStyle)
	u("PUT /api/team-styles/{id}", "admin", s.handleUpdateTeamStyle)
	u("PUT /api/team-styles/{id}/default", "admin", s.handleDefaultTeamStyle)
	u("DELETE /api/team-styles/{id}", "admin", s.handleDeleteTeamStyle)
	u("GET /api/team-templates", "viewer", s.handleListTeamTemplates)
	u("POST /api/team-templates", "editor", s.handleCreateTeamTemplate)
	u("GET /api/team-templates/{id}", "viewer", s.handleGetTeamTemplate)
	u("DELETE /api/team-templates/{id}", "editor", s.handleDeleteTeamTemplate)
	u("POST /api/team-templates/{id}/use", "editor", s.handleUseTeamTemplate)
	u("PUT /api/ai/presets", "admin", s.handlePutAIPresets)
	u("PUT /api/ai/enabled", "admin", s.handleSetAIEnabled)

	u("GET /api/icons", "viewer", s.handleListIcons)
	u("GET /api/icons/{id}/png", "viewer", s.handleIconPNG)
	u("POST /api/icons", "editor", s.handleAddIcon)
	u("DELETE /api/icons/{id}", "editor", s.handleDeleteIcon)

	u("GET /api/collections", "viewer", s.handleListCollections)
	u("POST /api/collections", "editor", s.handleCreateCollection)
	u("PATCH /api/collections/{id}", "editor", s.handleRenameCollection)
	u("DELETE /api/collections/{id}", "editor", s.handleDeleteCollection)

	u("GET /api/scenes", "viewer", s.handleListScenes)
	u("POST /api/scenes", "editor", s.handleCreateScene)
	u("PATCH /api/scenes/{id}", "editor", s.handlePatchScene)
	u("DELETE /api/scenes/{id}", "editor", s.handleDeleteScene)
	u("POST /api/scenes/{id}/restore", "editor", s.handleRestoreScene)
	u("POST /api/scenes/{id}/duplicate", "editor", s.handleDuplicateScene)
	u("GET /api/scenes/{id}/thumbnail", "viewer", s.handleThumbnail)

	u("GET /api/scenes/{id}/versions", "viewer", s.handleListVersions)
	u("POST /api/scenes/{id}/versions", "editor", s.handleCreateVersion)
	u("GET /api/scenes/{id}/versions/{vid}", "viewer", s.handleGetVersion)
	u("DELETE /api/scenes/{id}/versions/{vid}", "editor", s.handleDeleteVersion)
	u("POST /api/scenes/{id}/versions/{vid}/restore", "editor", s.handleRestoreVersion)

	u("GET /api/scenes/{id}/shares", "editor", s.handleListShares)
	u("POST /api/scenes/{id}/shares", "editor", s.handleCreateShare)
	u("DELETE /api/scenes/{id}/shares/{sid}", "editor", s.handleDeleteShare)
	u("GET /api/scenes/{id}/embeds", "editor", s.handleListEmbeds)
	u("POST /api/scenes/{id}/embeds", "editor", s.handleCreateEmbed)
	u("DELETE /api/scenes/{id}/embeds/{eid}", "editor", s.handleDeleteEmbed)

	u("POST /api/ai/text-to-diagram", "editor", s.handleTextToDiagram)
	u("POST /api/ai/image-to-diagram", "editor", s.handleImageToDiagram)
	u("POST /api/ai/edit-diagram", "editor", s.handleEditDiagram)
	u("POST /api/scenes/{id}/chat", "editor", s.handleChat)
	u("POST /api/scenes/{id}/review", "editor", s.handleReview)
	u("GET /api/ai/status", "editor", s.handleAIStatus)
	u("PUT /api/ai/key", "editor", s.handleSetAIKey)
	u("DELETE /api/ai/key", "editor", s.handleDeleteAIKey)
	u("GET /api/ai/models", "editor", s.handleAIModels)
	u("PUT /api/ai/choice", "editor", s.handleSetAIChoice)

	u("GET /api/tokens", "viewer", s.handleListTokens)
	u("POST /api/tokens", "viewer", s.handleCreateToken)
	u("DELETE /api/tokens/{id}", "viewer", s.handleRevokeToken)
	u("GET /api/tokens/calls", "viewer", s.handleListCalls)

	// Agents come in by token, through one gate for everything under these two paths.
	mux.Handle("/api/v1/", s.agentGate(s.agentREST()))
	mux.Handle("/mcp", s.agentGate(s.agentMCP()))
	// How a client gets a token without the person pasting one (oauth.go).
	s.oauthRoutes(mux, account)
	// What an agent without MCP reads to use the API; the same text for everybody.
	mux.HandleFunc("GET /llms.txt", s.handleAgentText)

	// The editing surface exists twice: for members by scene id, and for anyone
	// holding a share link by its token. Same handlers, different door.
	s.sceneRoutes(mux, "/api/scenes/{id}", s.memberAccess)
	s.sceneRoutes(mux, "/api/w/{workspace}/scenes/{id}", s.memberAccess)
	s.sceneRoutes(mux, "/api/public/s/{token}", s.linkAccess)
	mux.HandleFunc("GET /api/public/s/{token}/info", s.handleShareInfo)
	mux.HandleFunc("POST /api/public/s/{token}/unlock", s.handleShareUnlock)
	// Without a login, and on the same prefix as share links so the proxy already lets it
	// through. The token here is an embed token: it opens this picture and nothing else.
	mux.HandleFunc("GET /api/public/s/{token}/embed.svg", s.handleEmbedImage)

	// Without a login, only this method and this exact address (deploy/compose.yaml).
	mux.HandleFunc("POST "+cspReportPath, s.handleCSPReport)

	mux.HandleFunc("/api/", noSuchRoute)
	s.legalRoutes(mux)
	mux.HandleFunc("/", s.handleStatic)

	return s.securityHeaders(s.sameOrigin(s.publicGate(s.acceptanceGate(mux))))
}

// inWorkspace turns a pattern from before workspaces into the one that names the workspace.
func inWorkspace(pattern string) string {
	return strings.Replace(pattern, " /api/", " /api/w/{workspace}/", 1)
}

type access func(r *http.Request) (sceneID string, a actor, status int)

func (s *Server) sceneRoutes(mux *http.ServeMux, prefix string, acc access) {
	h := func(method, suffix string, needEdit bool, fn func(http.ResponseWriter, *http.Request, string, actor)) {
		if strings.Contains(prefix, "{workspace}") {
			s.routes = append(s.routes, method+" "+prefix+suffix)
		}
		fn = s.auditedScene(method+" /api/scenes/{id}"+suffix, fn)
		mux.HandleFunc(method+" "+prefix+suffix, func(w http.ResponseWriter, r *http.Request) {
			sceneID, a, status := acc(r)
			if status != 0 || (needEdit && !a.CanEdit) {
				unread(w, r)
			}
			if status == http.StatusTooManyRequests {
				tooMany429(w, time.Second)
				return
			}
			if status == http.StatusForbidden {
				writeError(w, status, suspendedMessage)
				return
			}
			if status != 0 {
				writeError(w, status, http.StatusText(status))
				return
			}
			if needEdit && !a.CanEdit {
				writeError(w, http.StatusForbidden, "read-only access")
				return
			}
			// A link's large bodies are read a few at a time.
			if a.Guest && r.Method != http.MethodGet {
				release, ok := s.takeHeavy(r)
				if !ok {
					unread(w, r)
					busy(w)
					return
				}
				defer release()
			}
			fn(w, r.WithContext(store.WithWorkspace(r.Context(), a.Workspace)), sceneID, a)
		})
	}
	h("GET", "", false, s.handleGetScene)
	h("PUT", "/content", true, s.handlePutContent)
	h("GET", "/files/{fileId}", false, s.handleGetFile)
	h("PUT", "/files/{fileId}", true, s.handlePutFile)
	h("GET", "/document", false, s.handleGetDocument)
	h("POST", "/document", true, s.handleAppendDocument)
	h("PUT", "/document", true, s.handleCompactDocument)
	h("GET", "/comments", false, s.handleListComments)
	h("POST", "/comments", false, s.handleCreateComment)
	h("PATCH", "/comments/{cid}", false, s.handlePatchComment)
	h("DELETE", "/comments/{cid}", false, s.handleDeleteComment)
	h("GET", "/ws", false, s.handleWS)
}

// sameOrigin rejects state-changing requests that a browser sent from another site.
// The session cookie belongs to the proxy in front, so this is the app's own CSRF gate.
// The reports of the content policy pass: WebKit sends them with "Origin: null", and they
// neither read the session nor change anything.
func (s *Server) sameOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions && r.URL.Path != cspReportPath {
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
				writeError(w, http.StatusForbidden, "cross-site request")
				return
			}
			if origin := r.Header.Get("Origin"); origin != "" {
				if u, err := url.Parse(origin); err != nil || u.Host != r.Host {
					writeError(w, http.StatusForbidden, "cross-origin request")
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

// ---------------------------------------------------------------- helpers

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// fail maps a store error to a response and logs what the client must not see.
func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if quota := store.QuotaOf(err); quota != "" {
		writeQuota(w, quota)
		return
	}
	if errors.Is(err, store.ErrInvalidContent) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.log.Error("request failed", "method", r.Method, "path", logPath(r), "err", err)
	writeError(w, http.StatusInternalServerError, "internal error")
}

// logPath is the path of a request as a log may keep it. The token of a link is in the
// path and opens the drawing, so a route that has one is logged by its pattern.
func logPath(r *http.Request) string {
	if strings.Contains(r.Pattern, "{token}") {
		_, path, _ := strings.Cut(r.Pattern, " ")
		return path
	}
	for _, public := range []string{"/api/public/", "/s/"} {
		if strings.HasPrefix(r.URL.Path, public) {
			return public + "…"
		}
	}
	return r.URL.Path
}

// writeQuota answers a write that the workspace's plan does not have room for. The name
// of the quota goes along, so the screen can say which.
func writeQuota(w http.ResponseWriter, quota string) {
	writeJSON(w, http.StatusPaymentRequired, map[string]string{"error": "the workspace reached a limit of its plan", "quota": quota})
}

func cleanTitle(s, def string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return def
	}
	if r := []rune(s); len(r) > 200 {
		s = string(r[:200])
	}
	return s
}

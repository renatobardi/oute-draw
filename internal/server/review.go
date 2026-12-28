package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/review"
	"github.com/renatobardi/oute-draw/internal/store"
)

// The review of a drawing by the model (#27). It runs by hand: the Revisar button of the
// editor, the REST route and the MCP tool all end in reviewScene, so they act the same.
// What the model finds becomes comments on the nodes; a finding that is already an open
// comment is not written again.

// reviewMaxTokens bounds the answer: a list of short findings.
const reviewMaxTokens = 3000

// reviewLocks lets one review of a drawing run at a time, so a double click, or a person and
// an agent together, do not write the same comment twice. A drawing has an entry only while
// a review of it runs or waits: the last one out removes it, so the map does not grow with
// the drawings that were ever reviewed (#202).
type reviewLocks struct {
	mu   sync.Mutex
	runs map[string]*reviewRun
}

type reviewRun struct {
	lock sync.Mutex
	refs int // reviews of this drawing running or waiting
}

// acquire waits for the turn of the drawing and returns what gives it back.
func (l *reviewLocks) acquire(sceneID string) (release func()) {
	l.mu.Lock()
	if l.runs == nil {
		l.runs = map[string]*reviewRun{}
	}
	r := l.runs[sceneID]
	if r == nil {
		r = &reviewRun{}
		l.runs[sceneID] = r
	}
	r.refs++
	l.mu.Unlock()

	r.lock.Lock()
	return func() {
		r.lock.Unlock()
		l.mu.Lock()
		if r.refs--; r.refs == 0 {
			delete(l.runs, sceneID)
		}
		l.mu.Unlock()
	}
}

// size is how many drawings have a review running or waiting.
func (l *reviewLocks) size() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.runs)
}

var reviewRuns reviewLocks

// reviewResult is what a review did.
type reviewResult struct {
	Findings []review.Finding `json:"findings"`
	// Created are the comments written by this run.
	Created []store.Comment `json:"created"`
	// Skipped is how many findings were already an open comment.
	Skipped int `json:"skipped"`
}

// swimlaneNoReview is what the review says to a swimlane; the screen shows it as it is (web/src/editor/review.ts).
const swimlaneNoReview = "A revisão ainda não vale para a raia: ela confere arquitetura e segurança."

// tableNoReview says the same to a table (#440).
const tableNoReview = "A revisão ainda não vale para a tabela: ela confere arquitetura e segurança."

// gridNoReview says the same to a grid (#441).
const gridNoReview = "A revisão ainda não vale para a grade: ela confere arquitetura e segurança."

// reviewScene reviews one drawing as the given person and leaves the comments in their name.
func (s *Server) reviewScene(ctx context.Context, userID, author, sceneID string) (reviewResult, error) {
	if !s.ai.Enabled() {
		return reviewResult{}, ai.ErrNotConfigured
	}
	// The agents come in here without passing a screen's door: the switch holds for them too.
	if s.aiOff(ctx) {
		return reviewResult{}, &agentError{status: http.StatusForbidden, msg: aiOffMessage}
	}
	rules, err := review.Rules()
	if err != nil {
		return reviewResult{}, err
	}
	sc, err := s.liveScene(ctx, sceneID)
	if err != nil {
		return reviewResult{}, err
	}
	code, err := s.sceneCode(ctx, sc)
	if err != nil {
		return reviewResult{}, err
	}
	if strings.TrimSpace(code) == "" {
		return reviewResult{}, refuse(http.StatusUnprocessableEntity, "this drawing has no diagram code to review")
	}
	outline, err := s.dsl.OutlineOf(ctx, code)
	if err != nil {
		return reviewResult{}, err
	}
	// The rules are about architecture and security, and a review spends credit (#439).
	if outline.Kind == dsl.KindSwimlane {
		return reviewResult{}, refuse(http.StatusUnprocessableEntity, "%s", swimlaneNoReview)
	}
	if outline.Kind == dsl.KindTable {
		return reviewResult{}, refuse(http.StatusUnprocessableEntity, "%s", tableNoReview)
	}
	if outline.Kind == dsl.KindGrid {
		return reviewResult{}, refuse(http.StatusUnprocessableEntity, "%s", gridNoReview)
	}
	nodes := make([]review.Node, len(outline.Nodes))
	for i, n := range outline.Nodes {
		nodes[i] = review.Node{ID: n.ID, Label: n.Label}
	}

	defer reviewRuns.acquire(sceneID)()

	res, err := s.ai.Complete(ctx, userID, ai.Request{System: review.System(rules), Prompt: review.Prompt(code, nodes), MaxTokens: reviewMaxTokens})
	if err != nil {
		return reviewResult{}, err
	}
	if res.Refused {
		return reviewResult{}, refuse(http.StatusUnprocessableEntity, "the model declined to review this drawing")
	}
	findings, err := review.Parse(unfence(res.Text), rules, nodes)
	if err != nil {
		return reviewResult{}, refuse(http.StatusBadGateway, "the AI did not answer with findings: try again")
	}

	// Re-read after the (slow) call: what is open now is what must not be repeated.
	existing, err := s.store.ListComments(ctx, sceneID)
	if err != nil {
		return reviewResult{}, err
	}
	open := map[string]bool{}
	for _, c := range existing {
		// Only a comment the review wrote counts, and written by the person it names.
		if c.AuthorID == nil || c.ThreadID != nil || c.ResolvedAt != nil {
			continue
		}
		if k, ok := review.KeyOf(c.Body, s.cfg.Secret, sceneID, *c.AuthorID); ok {
			open[k] = true
		}
	}
	out := reviewResult{Findings: findings, Created: []store.Comment{}}
	if out.Findings == nil {
		out.Findings = []review.Finding{}
	}
	for _, f := range findings {
		if open[review.Key(f.Rule, f.Node)] {
			out.Skipped++
			continue
		}
		n := store.NewComment{SceneID: sceneID, AuthorID: &userID, AuthorName: author, Body: review.Body(f, review.Mark(s.cfg.Secret, sceneID, userID, review.Key(f.Rule, f.Node))), Agent: true}
		if f.Node != "" {
			if el, ok := findNode(sc.Elements, f.Node); ok {
				n.X, n.Y = el.X+el.Width, el.Y
			}
		}
		c, err := s.store.CreateComment(ctx, n)
		if err != nil {
			// The comments already written stay, and the others must see them. A new run
			// finishes the job: what is open is not written again.
			if len(out.Created) > 0 {
				s.hub.Notify(sceneID, "comments", nil)
			}
			s.log.Error("review stopped midway", "scene", sceneID, "created", len(out.Created), "findings", len(findings), "err", err)
			return out, refuse(http.StatusInternalServerError, "the review stopped after writing %d of %d comments: run it again, what is already open is not repeated", len(out.Created), len(findings)-out.Skipped)
		}
		out.Created = append(out.Created, c)
	}
	if len(out.Created) > 0 {
		s.hub.Notify(sceneID, "comments", nil)
	}
	return out, nil
}

// reviewFailure turns what a review can fail with into an answer for the caller. ok is false
// for an error that is not a refusal worth telling.
func reviewFailure(err error) (status int, msg string, ok bool) {
	switch {
	case errors.Is(err, ai.ErrNotConfigured), errors.Is(err, ai.ErrKeysDisabled):
		return http.StatusNotImplemented, "AI is not configured on this server", true
	case errors.Is(err, ai.ErrNoCredit):
		return http.StatusPaymentRequired, "AI credit is used up: add your own API key in Settings", true
	case errors.Is(err, ai.ErrDailyLimit):
		return http.StatusServiceUnavailable, aiDailyLimitMessage, true
	case errors.Is(err, ai.ErrInputTooLarge):
		return http.StatusRequestEntityTooLarge, aiTooLargeMessage, true
	case errors.Is(err, ai.ErrRateLimited):
		return http.StatusTooManyRequests, "AI rate limit reached, try again shortly", true
	case errors.Is(err, ai.ErrKeyRejected):
		return http.StatusBadRequest, "the provider rejected this API key", true
	case errors.Is(err, ai.ErrKeyUnreadable):
		return http.StatusConflict, "your saved API key cannot be read: save it again in Settings", true
	case errors.Is(err, ai.ErrHouseKeyRejected):
		return http.StatusBadGateway, "AI credentials were rejected", true
	case errors.Is(err, ai.ErrUnpricedModel):
		return http.StatusBadGateway, "AI answered with a model that has no price", true
	case errors.Is(err, ai.ErrUnreachable), errors.Is(err, ai.ErrUpstream):
		return http.StatusBadGateway, "AI request failed", true
	}
	return 0, "", false
}

// handleReview is the Revisar button. The route needs an editor: the call is paid from the
// person's AI credit and writes comments, so who only reads gets 403.
func (s *Server) handleReview(w http.ResponseWriter, r *http.Request, u store.User) {
	if !s.aiOpen(w, r, u) {
		return
	}
	out, err := s.reviewScene(r.Context(), u.ID, u.Name, r.PathValue("id"))
	if err != nil {
		if status, msg, ok := reviewFailure(err); ok {
			writeError(w, status, msg)
			return
		}
		e := s.agentErr(err)
		writeError(w, e.status, e.msg)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

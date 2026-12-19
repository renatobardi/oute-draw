package server

import (
	"errors"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/store"
)

const ttdSystem = `You turn a description into one Mermaid diagram for a whiteboard.
Reply with the Mermaid source only: no code fences, no commentary before or after.
Prefer flowchart, sequenceDiagram or classDiagram, the types the whiteboard converts
into editable shapes. Keep labels short and in the language of the request.`

// aiError answers for what the AI door can fail with. Messages are in English and fixed:
// the screen translates them by status, and none of them carries a key.
func (s *Server) aiError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ai.ErrNotConfigured), errors.Is(err, ai.ErrKeysDisabled):
		writeError(w, http.StatusNotImplemented, "AI is not configured on this server")
	case errors.Is(err, ai.ErrNoCredit):
		writeJSON(w, http.StatusPaymentRequired, map[string]string{
			"error": "AI credit is used up: add your own API key in Settings",
			"code":  "credit_exhausted",
		})
	case errors.Is(err, ai.ErrBadKeyShape):
		writeError(w, http.StatusBadRequest, "that does not look like an API key")
	case errors.Is(err, ai.ErrKeyRejected):
		writeError(w, http.StatusBadRequest, "the provider rejected this API key")
	case errors.Is(err, ai.ErrKeyUnreadable):
		writeJSON(w, http.StatusConflict, map[string]string{
			"error": "your saved API key cannot be read: save it again in Settings",
			"code":  "key_unreadable",
		})
	case errors.Is(err, ai.ErrRateLimited):
		writeError(w, http.StatusTooManyRequests, "AI rate limit reached, try again shortly")
	case errors.Is(err, ai.ErrHouseKeyRejected):
		writeError(w, http.StatusBadGateway, "AI credentials were rejected")
	case errors.Is(err, ai.ErrUnpricedModel):
		writeError(w, http.StatusBadGateway, "AI answered with a model that has no price")
	case errors.Is(err, ai.ErrUnreachable):
		writeError(w, http.StatusBadGateway, "AI is unreachable")
	case errors.Is(err, ai.ErrUpstream):
		writeError(w, http.StatusBadGateway, "AI request failed")
	default:
		s.fail(w, r, err)
	}
}

// handleTextToDiagram asks the model for a Mermaid diagram; the editor converts it to
// shapes. The key and the charge are the AI door's business (internal/ai).
func (s *Server) handleTextToDiagram(w http.ResponseWriter, r *http.Request, u store.User) {
	if !s.ai.Enabled() {
		writeError(w, http.StatusNotImplemented, "AI is not configured on this server")
		return
	}
	var body struct {
		Prompt string `json:"prompt"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	prompt := strings.TrimSpace(body.Prompt)
	if len(prompt) < 3 || len(prompt) > 4000 {
		writeError(w, http.StatusBadRequest, "prompt must have between 3 and 4000 characters")
		return
	}
	res, err := s.ai.Complete(r.Context(), u.ID, ai.Request{System: ttdSystem, Prompt: prompt, MaxTokens: 16000})
	if err != nil {
		s.aiError(w, r, err)
		return
	}
	if res.Refused {
		writeError(w, http.StatusUnprocessableEntity, "the model declined this request")
		return
	}
	mermaid := strings.TrimSpace(res.Text)
	// The prompt asks for bare Mermaid; tolerate a fenced reply all the same.
	if strings.HasPrefix(mermaid, "```") {
		if _, rest, ok := strings.Cut(mermaid, "\n"); ok {
			mermaid = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(rest), "```"))
		}
	}
	if mermaid == "" {
		writeError(w, http.StatusBadGateway, "AI returned no diagram")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"mermaid": mermaid})
}

// aiStatusView is what the browser learns about AI. The own key is never in it: only
// whether there is one and its last four characters.
type aiStatusView struct {
	Enabled         bool   `json:"enabled"`
	CreditEnabled   bool   `json:"creditEnabled"`
	BalanceMicro    int64  `json:"balanceMicro"`
	OwnKeyAvailable bool   `json:"ownKeyAvailable"`
	HasOwnKey       bool   `json:"hasOwnKey"`
	OwnKeyHint      string `json:"ownKeyHint"`
}

func (s *Server) writeAIStatus(w http.ResponseWriter, r *http.Request, u store.User) {
	st, err := s.ai.Status(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, aiStatusView{
		Enabled: st.Enabled, CreditEnabled: st.CreditEnabled, BalanceMicro: st.BalanceMicro,
		OwnKeyAvailable: st.OwnKeyAvailable, HasOwnKey: st.HasOwnKey, OwnKeyHint: st.OwnKeyHint,
	})
}

func (s *Server) handleAIStatus(w http.ResponseWriter, r *http.Request, u store.User) {
	s.writeAIStatus(w, r, u)
}

func (s *Server) handleSetAIKey(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Key string `json:"key"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if !readJSON(w, r, &body) {
		return
	}
	if err := s.ai.SaveKey(r.Context(), u.ID, strings.TrimSpace(body.Key)); err != nil {
		s.aiError(w, r, err)
		return
	}
	s.writeAIStatus(w, r, u)
}

func (s *Server) handleDeleteAIKey(w http.ResponseWriter, r *http.Request, u store.User) {
	if err := s.ai.DeleteKey(r.Context(), u.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	s.writeAIStatus(w, r, u)
}

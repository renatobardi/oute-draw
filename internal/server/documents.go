package server

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/renatobardi/oute-draw/internal/store"
)

func (s *Server) handleGetDocument(w http.ResponseWriter, r *http.Request, sceneID string, _ actor) {
	doc, err := s.store.GetDocument(r.Context(), sceneID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

// handleAppendDocument stores one update. The live copy goes over the socket; this is
// what makes it last.
func (s *Server) handleAppendDocument(w http.ResponseWriter, r *http.Request, sceneID string, _ actor) {
	data, ok := readUpdate(w, r)
	if !ok {
		return
	}
	s.documentSaved(w, r, s.store.AppendDocument(r.Context(), sceneID, data))
}

func (s *Server) handleCompactDocument(w http.ResponseWriter, r *http.Request, sceneID string, _ actor) {
	last, err := strconv.ParseInt(r.URL.Query().Get("last"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid last")
		return
	}
	data, ok := readUpdate(w, r)
	if !ok {
		return
	}
	s.documentSaved(w, r, s.store.CompactDocument(r.Context(), sceneID, last, data))
}

func (s *Server) documentSaved(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, store.ErrTooLarge):
		writeError(w, http.StatusRequestEntityTooLarge, "document too large")
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "document changed meanwhile")
	default:
		s.fail(w, r, err)
	}
}

func readUpdate(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	if declaredTooLarge(w, r, store.MaxDocumentBytes, "document too large") {
		return nil, false
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, store.MaxDocumentBytes))
	var tooBig *http.MaxBytesError
	switch {
	case errors.As(err, &tooBig):
		writeError(w, http.StatusRequestEntityTooLarge, "document too large")
	case err != nil:
		writeError(w, http.StatusBadRequest, "upload interrupted")
	case len(data) == 0:
		writeError(w, http.StatusBadRequest, "empty update")
	default:
		return data, true
	}
	return nil, false
}

package server

import (
	_ "embed"
	"io"
	"net/http"
	"strings"
)

// llmsText is what an agent without MCP reads to use the REST API: one page, plain text,
// with the language in it (#370). A test runs what it teaches.
//
//go:embed llms.txt
var llmsText string

// languageGuide is the part of mcpGuide that is the language: it is written once.
func languageGuide() string {
	_, rules, _ := strings.Cut(mcpGuide, "Linguagem, ")
	return "Linguagem: " + rules
}

// handleAgentText answers without a login, like the page of the terms: it is the same
// text for everybody. The only thing in it that is not fixed is the address of this server.
func (s *Server) handleAgentText(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/plain; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	_, _ = io.WriteString(w, strings.NewReplacer("{{base}}", s.origin(r), "{{language}}", languageGuide(), "{{shapes}}", shapesGuide).Replace(llmsText))
}

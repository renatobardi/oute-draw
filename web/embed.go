// Package web carries the built front end inside the binary.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// The diagram language, built by vite.agent.config.ts. It runs on the server
// (internal/dsl) and is kept out of dist, so it is never served.
//
//go:embed all:dist-agent
var agent embed.FS

// AgentScript is the diagram language as one script; nil when it was not built.
func AgentScript() []byte {
	return script("dsl.js")
}

// DocumentScript reads a drawing's document into Markdown (web/vite.document.config.ts); nil
// when it was not built.
func DocumentScript() []byte {
	return script("document.js")
}

func script(name string) []byte {
	b, err := agent.ReadFile("dist-agent/" + name)
	if err != nil {
		return nil
	}
	return b
}

// Dist is the root of the built web app.
func Dist() fs.FS {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	return sub
}

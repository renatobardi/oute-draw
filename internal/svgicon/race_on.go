//go:build race

package svgicon

// raceBuild: the race detector maps its shadow memory inside the data limit, so the runtime does not start under it.
const raceBuild = true

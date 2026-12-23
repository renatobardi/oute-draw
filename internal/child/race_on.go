//go:build race

package child

// Race: the race detector maps its shadow memory inside the data limit, so the runtime does not start under it.
const Race = true

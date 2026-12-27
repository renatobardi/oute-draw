//go:build !race

package server

// Without the race detector the test binary itself is what the server starts (child_race_test.go).
func buildPlainChild() (func(), error) { return func() {}, nil }

func becomePlainChild() {}

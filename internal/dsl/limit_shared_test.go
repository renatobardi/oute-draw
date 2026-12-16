// What the time limit tests and the process that runs them in CI have in common.
// No build tag: each of the two sides compiles with only one of -race and !race.

package dsl

import (
	"testing"
	"time"
)

// sharedRunnerEnv, when set, gives the time limit tests their CI ceilings.
const sharedRunnerEnv = "DRAW_TEST_SHARED_RUNNER"

// innerMargin is what the outer test keeps for itself after the inner process is
// due, to print what that process said.
const innerMargin = 30 * time.Second

// innerTimeout is the -test.timeout of the inner process: before the outer
// deadline, so that a slow case is named by the inner process instead of being cut
// by the outer one. ok is false when there is no time left to run anything.
func innerTimeout(deadline time.Time, hasDeadline bool, now time.Time) (time.Duration, bool) {
	if !hasDeadline {
		return 30 * time.Minute, true
	}
	left := deadline.Sub(now) - innerMargin
	return left, left > 0
}

func TestInnerTimeoutEndsBeforeTheOuterOne(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name        string
		left        time.Duration
		hasDeadline bool
		want        time.Duration
		ok          bool
	}{
		{"default go test timeout", 10 * time.Minute, true, 10*time.Minute - innerMargin, true},
		{"part of it already spent", 4 * time.Minute, true, 4*time.Minute - innerMargin, true},
		{"nothing left", 10 * time.Second, true, 10*time.Second - innerMargin, false},
		{"outer without a timeout", 0, false, 30 * time.Minute, true},
	} {
		got, ok := innerTimeout(now.Add(c.left), c.hasDeadline, now)
		if got != c.want || ok != c.ok {
			t.Errorf("%s: %s, %v; want %s, %v", c.name, got, ok, c.want, c.ok)
		}
	}
}

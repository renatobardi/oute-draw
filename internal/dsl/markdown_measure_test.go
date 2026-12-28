package dsl

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"
)

// TestMeasureMarkdown prints the time and the peak memory of the interpreter's process for
// each hostile Markdown (#517), on Linux. It checks nothing and runs only when asked:
//
//	DRAW_MEASURE=1 go test -count=1 -timeout 30m -run 'MeasureMarkdown$' -v ./internal/dsl
func TestMeasureMarkdown(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	e := documentEngine(t, time.Minute)
	peak := regexp.MustCompile(`VmHWM:\s+(\d+) kB`)
	// A process of its own for each, so that the peak is of that call.
	call := func(markdown string, updates ...any) (state []byte, said string) {
		w, err := e.load(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		defer w.stop()
		cut := time.AfterFunc(time.Minute, func() { _ = w.cmd.Process.Kill() })
		defer cut.Stop()
		start := time.Now()
		answer, err := w.call("drawApplyMarkdown", append([]any{markdown}, updates...))
		took := time.Since(start).Seconds()
		if err != nil {
			return nil, fmt.Sprintf("%.1f s, ended: %v", took, err)
		}
		status, _ := os.ReadFile(fmt.Sprintf("/proc/%d/status", w.cmd.Process.Pid))
		mib := "?"
		if m := peak.FindSubmatch(status); m != nil {
			var kb int
			_, _ = fmt.Sscan(string(m[1]), &kb)
			mib = fmt.Sprint(kb >> 10)
		}
		var res struct {
			Applied
			Problem  string
			TooLarge bool
		}
		if string(answer[0]) != "ok" || json.Unmarshal(answer[1], &res) != nil {
			return nil, fmt.Sprintf("%.1f s, %s MiB, error %.80s", took, mib, answer[1])
		}
		result := fmt.Sprintf("%d KB", len(res.State)/1000)
		if res.TooLarge {
			result = "recusado: resultado grande demais"
		} else if res.Problem != "" {
			result, _, _ = strings.Cut("recusado: "+res.Problem, ":  ")
			result = result[:min(len(result), 60)]
		}
		return res.State, fmt.Sprintf("%.1f s, %s MiB, %s", took, mib, result)
	}
	for _, c := range hostileMarkdown() {
		load, _ := os.ReadFile("/proc/loadavg")
		first, _, _ := strings.Cut(string(load), " ")
		state, said := call(c.text)
		again := "—"
		if state != nil && c.change != "" {
			_, again = call(c.change, state)
		}
		t.Logf("| %s | %d | %s | %s | %s |", c.name, len(c.text), said, again, first)
	}
}

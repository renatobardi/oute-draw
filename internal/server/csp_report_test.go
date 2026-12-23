package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/config"
)

func cspReport(document, blocked, directive, disposition string) []byte {
	b, _ := json.Marshal(map[string]any{"csp-report": map[string]any{
		"document-uri": document, "blocked-uri": blocked, "effective-directive": directive, "violated-directive": directive,
		"disposition": disposition, "referrer": document, "source-file": document, "original-policy": "default-src 'self'", "script-sample": "segredo",
	}})
	return b
}

func withCSPLog(t *testing.T) (*env, *bytes.Buffer) {
	e := setup(t)
	logs := &bytes.Buffer{}
	e.srv.log = slog.New(slog.NewJSONHandler(&syncWriter{w: logs}, nil))
	e.srv.csp = newCSPReports(e.srv.log)
	return e, logs
}

// The route has no login: whoever writes to it gets a count in the log, and nothing of what
// they wrote but the name of a directive and a host.
func TestCSPReportsAreCountedWithoutAnyAddress(t *testing.T) {
	const token = "tok_SEGREDO-do-link-0123456789"
	e, logs := withCSPLog(t)
	send := func(want int, body []byte) {
		t.Helper()
		r := e.do("POST", cspReportPath, "", body, "Content-Type", "application/csp-report")
		if r.status != want {
			t.Errorf("%.120s = %d, want %d", body, r.status, want)
		}
		if strings.Contains(string(r.body), "SEGREDO") {
			t.Errorf("the answer repeats the report: %s", r.body)
		}
	}
	page := "https://draw.test/s/" + token + "?embed=1#" + token
	for range 3 {
		send(204, cspReport(page, "https://mal.exemplo.test/x/"+token+"?q="+token, "script-src-elem", "report"))
	}
	send(204, cspReport(page, "inline", "style-src-attr", "enforce"))
	send(204, cspReport("https://draw.test/scene/"+token, e.url+"/api/public/s/"+token, "connect-src", "report"))
	send(204, cspReport("https://draw.test/"+token, "https://"+strings.ToLower(token)+"@mal.test/", "img-src", token))
	send(204, cspReport("%zz", "chrome-extension://abcdef/x.js", "script-src", "report"))
	send(204, cspReport("https://draw.test/", "https://x\n\"level\":\"ERROR\"/", "img-src", "report"))
	send(204, cspReport("https://draw.test/", "https://"+strings.Repeat("a", 3000)+".test/", "img-src", "report"))
	// Without a disposition, the mode is the app's.
	e.srv.cfg.CSP = config.CSPEnforce
	send(204, cspReport(page, "inline", "script-src", ""))
	e.srv.cfg.CSP = config.CSPReport
	send(204, cspReport(page, "inline", "script-src", ""))
	// WebKit sends its reports without saying from where; no other route takes that.
	if r := e.do("POST", cspReportPath, "", cspReport(page, "eval", "script-src", "report"), "Origin", "null"); r.status != 204 {
		t.Errorf("Origin null = %d", r.status)
	}
	if r := e.do("POST", "/api/scenes", admin, map[string]string{"title": "x"}, "Origin", "null"); r.status != 403 {
		t.Errorf("Origin null on another route = %d, want 403", r.status)
	}
	// What is not a report.
	for _, bad := range []string{"", "{", "[]", `"x"`, "null", `{"csp-report":7}`, `{"csp-report":{}}`, `{"csp-report":{"effective-directive":"` + token + `"}}`,
		strings.Repeat("[", 8000)} {
		send(400, []byte(bad))
	}
	send(413, cspReport(page, strings.Repeat("a", maxCSPReport), "img-src", "report"))
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		if r := e.do(method, cspReportPath, "", nil); r.status != 404 && r.status != 405 {
			t.Errorf("%s = %d", method, r.status)
		}
	}
	for _, near := range []string{cspReportPath + "/", cspReportPath + "/x", cspReportPath + "x"} {
		if r := e.do("POST", near, "", cspReport(page, "inline", "img-src", "report")); r.status != 404 {
			t.Errorf("%s = %d, want 404", near, r.status)
		}
	}
	if logs.Len() != 0 {
		t.Errorf("something went to the log before the count: %s", logs)
	}

	e.srv.csp.flush()
	text := logs.String()
	if strings.Contains(strings.ToLower(text), "segredo") || strings.Contains(text, "draw.test") || strings.Contains(text, "127.0.0.1") {
		t.Fatalf("the log has part of an address: %s", text)
	}
	type line struct {
		Level, Msg, Directive, Blocked, Page, Mode string
		Count                                      int
	}
	got := map[string]int{}
	for _, l := range strings.Split(strings.TrimSpace(text), "\n") {
		var v line
		if err := json.Unmarshal([]byte(l), &v); err != nil || v.Level != "INFO" || v.Msg != "csp violation" {
			t.Fatalf("log line %s: %v", l, err)
		}
		got[strings.Join([]string{v.Directive, v.Blocked, v.Page, v.Mode}, " ")] = v.Count
	}
	want := map[string]int{
		"script-src-elem https://mal.exemplo.test /s report": 3,
		"style-src-attr inline /s enforce":                   1,
		"connect-src self /scene report":                     1,
		"img-src https://mal.test other report":              1,
		"script-src extension other report":                  1,
		"img-src other / report":                             2,
		"script-src eval /s report":                          1,
		"script-src inline /s enforce":                       1,
		"script-src inline /s report":                        1,
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("counts = %v\nwant     %v", got, want)
	}
	logs.Reset()
	if e.srv.csp.flush(); logs.Len() != 0 {
		t.Errorf("the count was written twice: %s", logs)
	}
}

// However many reports come, and however different, the log of a round and the memory are bounded.
func TestCSPReportsAreBounded(t *testing.T) {
	e, logs := withCSPLog(t)
	refused := 0
	for i := range cspBurst + 20 {
		r := e.do("POST", cspReportPath, "", cspReport("https://draw.test/", fmt.Sprintf("https://h%d.test/", i), "img-src", "report"))
		if r.status == 429 {
			refused++
		} else if r.status != 204 {
			t.Fatalf("report %d = %d: %s", i, r.status, r.body)
		}
	}
	if refused < 15 {
		t.Errorf("%d refused of %d from one address", refused, cspBurst+20)
	}
	e.srv.csp.ip = newLimiter(1, 1_000_000) // many addresses
	refused = 0
	for i := range cspAllBurst {
		if e.do("POST", cspReportPath, "", cspReport("https://draw.test/", fmt.Sprintf("https://g%d.test/", i), "img-src", "report")).status == 429 {
			refused++
		}
	}
	if refused == 0 {
		t.Error("all the addresses together have no limit")
	}
	e.srv.csp.flush()
	if n := strings.Count(logs.String(), "\n"); n > maxCSPKinds+1 {
		t.Errorf("%d lines in one round, want at most %d", n, maxCSPKinds+1)
	}
	if !strings.Contains(logs.String(), `"directive":"other"`) {
		t.Errorf("what did not fit was not counted")
	}
}

// The policy tells the browser where to report, in the two modes that have one.
func TestThePolicyNamesTheReportAddress(t *testing.T) {
	if !strings.HasSuffix(appContentPolicy, "; report-uri "+cspReportPath) {
		t.Fatalf("policy = %s", appContentPolicy)
	}
	if strings.Contains(apiContentPolicy, "report-uri") {
		t.Error("an API answer reports too")
	}
	if cspEvery < time.Minute {
		t.Errorf("the log gets a round every %v", cspEvery)
	}
}

package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The access log (docs/auditoria.md): which account, or which share link, reached the
// application, from which address and when. The first access of each account and address in
// an hour is written; the others are known from memory and cost no trip to the database.

const (
	// accessWait bounds how long the write may hold the one request that makes it.
	accessWait = 2 * time.Second
	// accessRetry is how long a failed write waits before another request tries again.
	accessRetry = 30 * time.Second
	// accessPer64 is how many addresses of one IPv6 /64 are written per account, or link,
	// and hour. One subscriber has 2^64 of them: past this, one line stands for the rest.
	accessPer64 = 32
)

type accessKey struct {
	who string
	ip  netip.Prefix
}

type accessSeen struct {
	mu   sync.Mutex
	hour time.Time
	// seen holds what this hour already has; a time that is not zero is a write that
	// failed, and when it may be tried again.
	seen map[accessKey]time.Time
	in64 map[accessKey]int
}

// take reports whether this access has to be written, and with which address.
func (a *accessSeen) take(who string, ip netip.Addr, now time.Time) (accessKey, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if hour := now.UTC().Truncate(time.Hour); a.seen == nil || hour.After(a.hour) {
		a.hour, a.seen, a.in64 = hour, map[accessKey]time.Time{}, map[accessKey]int{}
	}
	key := accessKey{who, netip.PrefixFrom(ip, ip.BitLen())}
	retry, known := a.seen[key]
	if !known && ip.Is6() {
		p, _ := ip.Prefix(64)
		block := accessKey{who, p}
		if a.in64[block] < accessPer64 {
			a.in64[block]++
		} else {
			key = block
			retry, known = a.seen[key]
		}
	}
	if known && (retry.IsZero() || now.Before(retry)) {
		return key, false
	}
	a.seen[key] = time.Time{}
	return key, true
}

func (a *accessSeen) failed(key accessKey, now time.Time) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.seen[key] = now.Add(accessRetry)
}

// noteAccount writes the access of a person, known by the e-mail of the login.
func (s *Server) noteAccount(r *http.Request, email string) {
	s.noteAccess(r, email, func() store.Access { return store.Access{AccountKey: s.accountKey(email)} })
}

// noteLink writes the access of whoever came by a share link.
func (s *Server) noteLink(r *http.Request, linkID string) {
	s.noteAccess(r, "link:"+linkID, func() store.Access { return store.Access{LinkID: linkID} })
}

func (s *Server) noteAccess(r *http.Request, who string, entry func() store.Access) {
	ip := s.sourceIP(r)
	if !ip.IsValid() {
		return
	}
	now := time.Now()
	key, write := s.access.take(who, ip, now)
	if !write {
		return
	}
	a := entry()
	a.IP, a.At = key.ip, now
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), accessWait)
	defer cancel()
	if err := s.store.RecordAccess(ctx, a); err != nil {
		s.access.failed(key, now)
		s.log.Error("access log", "err", err)
	}
}

// AccountKey stands for an account where its e-mail must not be kept: a keyed hash, the same
// for the same address, from which the address does not come back.
func AccountKey(secret []byte, email string) []byte {
	m := hmac.New(sha256.New, secret)
	m.Write([]byte("oute-draw account\x00" + strings.ToLower(strings.TrimSpace(email))))
	return m.Sum(nil)
}

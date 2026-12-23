package store

import (
	"crypto/tls"
	"net"
	"testing"
)

type addrConn struct {
	net.Conn
	remote net.Addr
}

func (c addrConn) RemoteAddr() net.Addr { return c.remote }

func TestInTheClear(t *testing.T) {
	remote := addrConn{remote: &net.TCPAddr{IP: net.ParseIP("192.0.2.1"), Port: 5432}}
	for name, c := range map[string]struct {
		conn net.Conn
		want bool
	}{
		"remote, no TLS": {remote, true},
		"remote, TLS":    {tls.Client(remote, &tls.Config{ServerName: "db.example.com"}), false},
		"loopback":       {addrConn{remote: &net.TCPAddr{IP: net.ParseIP("127.0.0.1")}}, false},
		"loopback, IPv6": {addrConn{remote: &net.TCPAddr{IP: net.IPv6loopback}}, false},
		"unix socket":    {addrConn{remote: &net.UnixAddr{Name: "/tmp/.s.PGSQL.5432", Net: "unix"}}, false},
	} {
		if got := inTheClear(c.conn); got != c.want {
			t.Errorf("%s: %v, want %v", name, got, c.want)
		}
	}
}

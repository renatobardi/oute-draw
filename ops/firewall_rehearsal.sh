#!/usr/bin/env bash
# firewall_rehearsal.sh — tries the firewall of the LXC (ops/provision_lxc.sh) in network namespaces.
#
#   sudo ./ops/firewall_rehearsal.sh
#
# Builds, on this machine only, the host, the monitor, a neighbour LXC, the database, the app's LXC with a
# container behind a DNAT as Docker does, and an "internet"; loads what --print-firewall prints for each
# mode and requires every flow below to pass or to stop. Reaches no server. Needs root, iproute2, nftables
# and python3; WAIT=4 helps on a slow machine. Without IPv6 in the kernel it says so and covers IPv4 only. It does not run Docker itself.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "needs root" >&2; exit 2; }

P=fwr$$
TMP="$(mktemp -d)"
cleanup() {
  for n in host monitor neighbour db lxc app net; do
    ip netns pids "$P-$n" 2>/dev/null | xargs -r kill 2>/dev/null || true
    ip netns del "$P-$n" 2>/dev/null || true
  done
  rm -rf "$TMP"
}
trap cleanup EXIT
in_ns() { local n="$1"; shift; ip netns exec "$P-$n" "$@"; }

V6=1; [ -e /proc/net/if_inet6 ] || V6=0

cat > "$TMP/net.py" <<'PY'
import os, socket, struct, sys, threading, time
WAIT = float(os.environ.get("WAIT", "1.5"))  # seconds until a flow counts as stopped
def fam(a): return socket.AF_INET6 if ":" in a else socket.AF_INET
def serve(ports):
    def tcp(s):
        while True:
            c, _ = s.accept()
            threading.Thread(target=lambda c=c: [c.sendall(d) for d in iter(lambda: c.recv(64), b"")], daemon=True).start()
    def udp(s):
        while True:
            d, a = s.recvfrom(64); s.sendto(d, a)
    for p in ports:
        for f, a in ((socket.AF_INET, "0.0.0.0"), (socket.AF_INET6, "::")):
            for kind, run in ((socket.SOCK_STREAM, tcp), (socket.SOCK_DGRAM, udp)):
                try: s = socket.socket(f, kind)
                except OSError: continue
                if f == socket.AF_INET6: s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind((a, p))
                if kind == socket.SOCK_STREAM: s.listen()
                threading.Thread(target=run, args=(s,), daemon=True).start()
    print("up", flush=True); threading.Event().wait()
def csum(b):
    t = sum(struct.unpack("!%dH" % (len(b) // 2), b)); t = (t >> 16) + (t & 0xffff); return ~(t + (t >> 16)) & 0xffff
def ask(proto, addr, port, sport):
    if proto == "ping":
        v6 = ":" in addr
        s = socket.socket(fam(addr), socket.SOCK_RAW, socket.IPPROTO_ICMPV6 if v6 else socket.IPPROTO_ICMP); s.settimeout(WAIT)
        body = struct.pack("!HH", os.getpid() & 0xffff, 1) + b"ensaio!!"
        s.sendto(struct.pack("!BBH", 128 if v6 else 8, 0, 0 if v6 else csum(b"\x08\0\0\0" + body)) + body, (addr, 0))
        while True:
            d = s.recv(256)
            if (d[:1] == b"\x81" and d[4:] == body) if v6 else (d[20:21] == b"\0" and d[24:] == body): return
    s = socket.socket(fam(addr), socket.SOCK_STREAM if proto == "tcp" else socket.SOCK_DGRAM); s.settimeout(WAIT)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if sport: s.bind(("::" if ":" in addr else "0.0.0.0", sport))
    s.connect((addr, port))
    for _ in range(1 if proto == "tcp" else 3):  # UDP does not send again by itself
        s.send(b"oi")
        try: s.recv(8); return
        except TimeoutError: s.settimeout(WAIT / 2)
    raise TimeoutError
cmd, *a = sys.argv[1:]
if cmd == "serve": serve([int(p) for p in a])
elif cmd == "ask":
    try: ask(a[0], a[1], int(a[2]), int(a[3]))
    except OSError: sys.exit(1)
elif cmd == "hold":  # one connection kept open; a line on stdin is echoed through it
    s = socket.create_connection((a[0], int(a[1])), 5); print("up", flush=True)
    for line in sys.stdin:
        s.settimeout(3); s.sendall(b"oi"); print("alive" if s.recv(8) == b"oi" else "dead", flush=True)
elif cmd == "ra":  # a router advertisement: default route, no prefix
    s = socket.socket(socket.AF_INET6, socket.SOCK_RAW, socket.IPPROTO_ICMPV6)
    s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_MULTICAST_HOPS, 255)
    s.sendto(struct.pack("!BBHBBHII", 134, 0, 0, 64, 0, 600, 0, 0), ("ff02::1", 0, 0, socket.if_nametoindex(a[0])))
PY

# --- the network -----------------------------------------------------------------------------------
GW=10.9.0.1 MON=10.9.0.31 NEI=10.9.0.60 DB=10.9.0.51 LXC=10.9.0.45 APP=172.30.0.2 WEB=203.0.113.10
GW6=fd09::1 MON6=fd09::31 NEI6=fd09::60 DB6=fd09::51 LXC6=fd09::45 APP6=fd30::2 WEB6=2001:db8:f::10
for n in host monitor neighbour db lxc app net; do ip netns add "$P-$n"; in_ns "$n" ip link set lo up; done
addr() { in_ns "$1" ip addr add "$3" dev "$2"; [ "$V6" = 0 ] || in_ns "$1" ip -6 addr add "$4" dev "$2" nodad; in_ns "$1" ip link set "$2" up; }
via()  { in_ns "$1" ip route add "$2" via "$3"; [ "$V6" = 0 ] || in_ns "$1" ip -6 route add "$4" via "$5"; }
wire() { # <ns> <if> <ns> <if>
  ip link add "v$$a" type veth peer name "v$$b"
  ip link set "v$$a" netns "$P-$1"; in_ns "$1" ip link set "v$$a" name "$2"
  ip link set "v$$b" netns "$P-$3"; in_ns "$3" ip link set "v$$b" name "$4"
}
in_ns host ip link add br0 type bridge; addr host br0 $GW/24 $GW6/64
for n in monitor neighbour db lxc; do
  wire host "p-$n" "$n" eth0; in_ns host ip link set "p-$n" master br0 up
done
addr monitor eth0 $MON/24 $MON6/64; addr neighbour eth0 $NEI/24 $NEI6/64
addr db eth0 $DB/24 $DB6/64; addr lxc eth0 $LXC/24 $LXC6/64
wire host up0 net eth0; addr host up0 203.0.113.1/24 2001:db8:f::1/64; addr net eth0 $WEB/24 $WEB6/64
for a in 169.254.169.254 100.64.0.9 192.168.9.9; do in_ns net ip addr add $a/32 dev eth0; in_ns host ip route add $a via $WEB; done
# preferred_lft 0: it is never the source of an answer.
[ "$V6" = 0 ] || { in_ns net ip -6 addr add fd99::9/128 dev eth0 nodad preferred_lft 0; in_ns host ip -6 route add fd99::9 via $WEB6; }
in_ns lxc ip link add br-app type bridge; addr lxc br-app 172.30.0.1/24 fd30::1/64
wire lxc c-app app eth0; in_ns lxc ip link set c-app master br-app up; addr app eth0 $APP/24 $APP6/64
via app default 172.30.0.1 default fd30::1
via net default 203.0.113.1 default 2001:db8:f::1
for n in monitor neighbour db; do via $n default $GW default $GW6; done
via lxc default $GW default $GW6
# IPv6 has no NAT here: whoever knows the way to the container goes straight to it.
if [ "$V6" = 1 ]; then for n in host monitor neighbour db; do in_ns $n ip -6 route add fd30::/64 via $LXC6; done; fi
for n in host lxc; do
  in_ns $n sysctl -qw net.ipv4.ip_forward=1; [ "$V6" = 0 ] || in_ns $n sysctl -qw net.ipv6.conf.all.forwarding=1
done
# A UDP exchange with fixed ports would count as established in the next mode.
in_ns lxc sysctl -qw net.netfilter.nf_conntrack_udp_timeout=1 net.netfilter.nf_conntrack_udp_timeout_stream=1
# What Docker does with a published port and with what leaves.
in_ns lxc nft -f - <<NFT
table ip nat {
  chain pre { type nat hook prerouting priority dstnat; ip daddr $LXC tcp dport 3830 dnat to $APP:4180; }
  chain post { type nat hook postrouting priority srcnat; ip saddr 172.30.0.0/24 oifname "eth0" masquerade; }
}
NFT
# A neighbour that routes through the LXC reaches a container by its own address.
in_ns neighbour ip route add 172.30.0.0/24 via $LXC

listen() { local n="$1"; shift; in_ns "$n" python3 "$TMP/net.py" serve "$@" > "$TMP/up-$n" & }
listen host 22 53 67 547 8443; listen monitor 3001; listen neighbour 443 5432; listen db 5433 22
listen lxc 22 68 546 9100; listen app 4180 8080 9999; listen net 25 53 80 443 465 587 6667
for n in host monitor neighbour db lxc app net; do
  for _ in $(seq 100); do [ -s "$TMP/up-$n" ] && break; sleep 0.2; done
  [ -s "$TMP/up-$n" ] || { echo "no listeners in $n" >&2; exit 1; }
done

# --- the flows: from proto IPv4 IPv6 port source-port | today (ports) | strict | what ----------------
# "-" in an address: no such flow in that family.
FLOWS="
host      tcp  $LXC  -      3830 0   pass pass nginx do host na porta do app
monitor   tcp  $LXC  -      3830 0   pass pass monitor na porta do app
neighbour tcp  $LXC  -      3830 0   stop stop vizinho na porta do app
neighbour tcp  $APP  $APP6  4180 0   4+6  stop vizinho direto no proxy do container
neighbour tcp  $APP  $APP6  8080 0   4+6  stop vizinho direto no app do container
neighbour tcp  $APP  $APP6  9999 0   pass stop vizinho em outra porta do container
host      tcp  $LXC  -      22   0   pass pass SSH do host
monitor   ping $LXC  -      0    0   pass pass ping do monitor
neighbour tcp  $LXC  $LXC6  22   0   pass stop vizinho no SSH do LXC
neighbour tcp  $LXC  $LXC6  9100 0   pass stop vizinho em outra porta do LXC
neighbour ping $LXC  $LXC6  0    0   pass stop ping do vizinho
net       tcp  $LXC  $LXC6  22   0   pass stop internet no SSH do LXC
host      udp  $LXC  -      68   67  pass pass DHCP do host para o LXC
lxc       udp  $GW   -      67   68  pass pass DHCP do LXC para o host
neighbour udp  $LXC  -      68   67  pass stop DHCP de um vizinho
lxc       udp  $GW   $GW6   53   0   pass pass LXC no DNS do host
lxc       tcp  $GW   $GW6   53   0   pass pass LXC no DNS do host por TCP
lxc       tcp  $DB   -      5433 0   pass pass LXC no banco
lxc       tcp  $DB   $DB6   22   0   pass stop LXC em outra porta do banco
lxc       tcp  $GW   $GW6   8443 0   pass stop LXC em outra porta do host
lxc       tcp  $NEI  $NEI6  443  0   pass stop LXC num vizinho
lxc       tcp  $WEB  $WEB6  443  0   pass pass LXC no registro de imagens
lxc       tcp  $WEB  $WEB6  80   0   pass pass LXC nos pacotes do sistema
lxc       tcp  $WEB  $WEB6  6667 0   pass stop LXC em outra porta da internet
lxc       tcp  169.254.169.254 - 80 0 pass stop LXC nos metadados
app       tcp  $DB   -      5433 0   pass pass app no banco
app       udp  $WEB  $WEB6  53   0   pass pass app no DNS da internet
app       tcp  $WEB  $WEB6  53   0   pass pass app no DNS da internet por TCP
app       udp  $GW   $GW6   53   0   pass pass app no DNS do host
app       tcp  $WEB  $WEB6  443  0   pass pass app na IA e no login
app       tcp  $WEB  $WEB6  465  0   pass pass app no SMTP com TLS
app       tcp  $WEB  $WEB6  587  0   pass pass app no SMTP com STARTTLS
app       tcp  $WEB  $WEB6  80   0   pass stop app na internet sem TLS
app       tcp  $WEB  $WEB6  25   0   pass stop app no SMTP entre servidores
app       tcp  $NEI  $NEI6  443  0   pass stop app num vizinho
app       tcp  $NEI  $NEI6  5432 0   pass stop app noutro serviço de um vizinho
app       tcp  $DB   $DB6   22   0   pass stop app em outra porta do banco
app       tcp  $GW   $GW6   8443 0   pass stop app em outra porta do host
app       tcp  $MON  $MON6  3001 0   pass stop app no monitor
app       tcp  169.254.169.254 - 80 0 pass stop app nos metadados
app       tcp  100.64.0.9 - 443  0   pass stop app na rede da VPN
app       tcp  192.168.9.9 fd99::9 443 0 pass stop app noutra faixa privada
app       tcp  172.30.0.1 fd30::1 22 0 pass stop app no próprio LXC
"

bad=0 n=0
one() { # <mode> <family> <from> <proto> <addr> <port> <sport> <want> <what>
  local got=stop
  in_ns "$3" python3 "$TMP/net.py" ask "$4" "$5" "$6" "$7" 2>/dev/null && got=pass
  n=$((n + 1))
  if [ "$got" = "$8" ]; then printf '  [ok]    %-7s IPv%s %-4s %s\n' "$1" "$2" "$got" "$9"
  else printf '  [ERRO]  %-7s IPv%s %-4s, esperado %s: %s\n' "$1" "$2" "$got" "$8" "$9"; bad=$((bad + 1)); fi
}
check() { # <what> <command...>
  local what="$1"; shift; n=$((n + 1))
  if "$@"; then echo "  [ok]    $what"; else echo "  [ERRO]  $what"; bad=$((bad + 1)); fi
}
load() {
  LXC_FIREWALL="$1" HOST_GW_IP=$GW HOST_GW_IP6="$([ "$V6" = 0 ] || echo $GW6)" MONITOR_IP=$MON DB_HOST=$DB DB_PORT=5433 LXC_IP=$LXC \
    DB_PORT=5433 DRAW_PUBLISH_PORT=3830 bash ops/provision_lxc.sh --print-firewall | in_ns lxc nft -f -
}

# A connection to the database opened before any change has to live through all of them.
mkfifo "$TMP/hold"; in_ns app python3 "$TMP/net.py" hold $DB 5433 < "$TMP/hold" > "$TMP/held" &
exec 9> "$TMP/hold"
for _ in $(seq 50); do [ -s "$TMP/held" ] && break; sleep 0.2; done
alive() { echo >&9; for _ in $(seq 20); do [ "$(grep -c alive "$TMP/held")" -ge "$1" ] && return 0; sleep 0.2; done; return 1; }

turn=0
for mode in ports observe strict ports; do
  load "$mode"; turn=$((turn + 1)); echo ">> $mode"
  while read -r from proto a4 a6 port sport ports strict what; do
    [ -n "$from" ] || continue
    want="$ports"; [ "$mode" != strict ] || want="$strict"
    w4="$want" w6="$want"
    [ "$want" != 4+6 ] || { w4=stop; w6=pass; }   # today IPv4 is dropped and IPv6 is not
    [ "$a4" = - ] || one "$mode" 4 "$from" "$proto" "$a4" "$port" "$sport" "$w4" "$what" </dev/null
    [ "$a6" = - ] || [ "$V6" = 0 ] || one "$mode" 6 "$from" "$proto" "$a6" "$port" "$sport" "$w6" "$what" </dev/null
  done <<< "$FLOWS"
  check "$mode: a conexão com o banco aberta antes continua" alive "$turn"
  if [ "$mode" = observe ]; then
    seen() { in_ns lxc nft list set inet oute_draw cut4 | tr -d '\n' | grep -q "$1"; }
    check "observe: lista o que o strict barraria" seen "$LXC . 169.254.169.254 . tcp . 80"
    notseen() { ! seen "$1"; }
    check "observe: não lista o que o strict deixa passar" notseen "$DB . tcp . 5433"
  fi
  if [ "$V6" = 1 ]; then
    ra() {
      in_ns lxc ip -6 route del default; in_ns lxc sysctl -qw net.ipv6.conf.eth0.accept_ra=2
      in_ns lxc ip -6 neigh flush all; in_ns host python3 "$TMP/net.py" ra br0; sleep 1
      local ok=0; in_ns lxc ip -6 route show default | grep -q 'proto ra' || ok=1
      in_ns lxc ip -6 route flush default 2>/dev/null || true; in_ns lxc ip -6 route add default via $GW6; return $ok
    }
    check "$mode: o LXC aprende a rota IPv6 do host (RA)" ra
  fi
done

echo
[ "$V6" = 1 ] || echo "IPv6 NÃO ensaiado: este kernel está sem IPv6."
if [ "$bad" = 0 ]; then echo "$n conferências, todas como esperado."; else echo "$bad de $n conferências fora do esperado."; exit 1; fi

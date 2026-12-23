#!/usr/bin/env bash
# Known vulnerabilities reachable from the Go code, judged with the Go that compiles the
# image: the `golang:` tag of the Dockerfile's build stage. A newer Go on the machine has
# another standard library and would hide what ships.
#   bash scripts/govulncheck.sh            uses the `go` on PATH; refuses another Go line
#   bash scripts/govulncheck.sh --docker   runs inside the Dockerfile's golang image (CI)
set -euo pipefail

# Pinned: a scanner that changes by itself would change what a green run means.
GOVULNCHECK_VERSION=v1.11.0

cd "$(dirname "$0")/.."

image="$(sed -nE 's/^FROM[[:space:]]+(--platform=[^[:space:]]+[[:space:]]+)?(golang:[^[:space:]]+)[[:space:]]+AS[[:space:]]+build[[:space:]]*$/\2/p' Dockerfile)"
line="$(printf '%s' "$image" | sed -nE 's/^golang:([0-9]+\.[0-9]+).*/\1/p')"
[ -n "$line" ] || { echo "govulncheck: no 'FROM golang:<x.y> AS build' in the Dockerfile" >&2; exit 2; }

if [ "${1:-}" = "--docker" ]; then
  # Read-only mount: the scan changes nothing in the checkout. -buildvcs=false because the
  # checkout belongs to another user inside the container.
  exec docker run --rm -v "$PWD:/src:ro" -w /src -e GOFLAGS=-buildvcs=false -e GOTOOLCHAIN=local \
    "$image" bash scripts/govulncheck.sh
fi

# local: the `go` on PATH answers for itself, instead of quietly fetching another toolchain.
export GOTOOLCHAIN=local
go version
have="$(go env GOVERSION)"
case "$have" in
  "go$line" | "go$line".*) ;;
  *)
    echo "govulncheck: the Dockerfile builds with Go $line ($image) and this is $have." >&2
    echo "Run 'bash scripts/govulncheck.sh --docker', or put Go $line on PATH." >&2
    exit 2
    ;;
esac

bin="$(mktemp -d)"
trap 'rm -rf "$bin"' EXIT
GOBIN="$bin" GOFLAGS= go install "golang.org/x/vuln/cmd/govulncheck@$GOVULNCHECK_VERSION"
"$bin/govulncheck" -version
"$bin/govulncheck" ./...

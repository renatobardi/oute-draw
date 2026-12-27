#!/usr/bin/env bash
# The server suite in two halves, one per CI job: each test is alone with its database, so the
# suite runs one test at a time and only another machine makes it shorter.
#   bash scripts/server-tests.sh 1|2      needs DRAW_TEST_DATABASE_URL
# Half 2 is whatever half 1 does not run (the same list, in -skip), so no test is left out of both.
set -euo pipefail

cd "$(dirname "$0")/.."

half="$(sed -nE 's/^func (Test[A-Za-z0-9_]+)\(t \*testing\.T\).*/\1/p' internal/server/*_test.go |
  grep -vx TestMain | awk 'NR % 2' | paste -sd '|' -)"
[ -n "$half" ] || { echo "server-tests: no test found in internal/server" >&2; exit 2; }

case "${1:-}" in
  1) exec go test -race -timeout 20m -run "^($half)\$" ./internal/server ;;
  2) exec go test -race -timeout 20m -skip "^($half)\$" ./internal/server ;;
  *) echo "usage: $0 1|2" >&2; exit 2 ;;
esac

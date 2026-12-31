#!/usr/bin/env bash
# The same calls on main and on this branch (#519): internal/server/agent_against_base_test.go.
#   OUTE_BASE=<a clean tree of main> [OUTE_SEMENTE=n] bash internal/server/testdata/contra-a-base.sh compara|carga
# It runs at the root of a clean tree of the branch, builds what the server tests need in both,
# and takes a Postgres of its own from oute-postgres. It copies the tests into OUTE_BASE.
set -euo pipefail

what=${1:?compara or carga}
base=${OUTE_BASE:?the tree of main}
head=$(pwd)
out=$(mktemp -d)
trap 'rm -rf "${out:?}"' EXIT
# It may run from a service whose PATH does not have the tools of the machine.
pg=$(command -v oute-postgres || echo /opt/oute-kit/bin/oute-postgres)

for tree in "$head" "$base"; do
  (cd "$tree/web" && { npm ci --ignore-scripts && npm run prebuild && npx vite build -c vite.agent.config.ts && npx vite build -c vite.document.config.ts; } >"$out/web.log" 2>&1) ||
    { tail -30 "$out/web.log"; exit 1; }
done
# agent_document_test.go: the branch lets its test document have a client of its own.
cp "$head"/internal/server/{agent_against_base_test.go,agent_document_test.go} "$base"/internal/server/

run() { # tree, name of the output, test
  (cd "$1" && OUTE_SAIDA="$out/$2" "$pg" --schema draw_test --em DRAW_TEST_DATABASE_URL -- \
    go test -tags againstbase -count=1 -timeout 15m -run "^$3\$" -v ./internal/server >"$out/$2.log" 2>&1) ||
    { grep -v '^ *20[0-9][0-9]/' "$out/$2.log" | tail -30; return 1; }
}

case $what in
compara)
  run "$head" head TestAgainstBaseOperations &
  one=$!
  run "$base" base TestAgainstBaseOperations &
  two=$!
  failed=0
  wait "$one" || failed=1
  wait "$two" || failed=1
  [ "$failed" = 0 ]
  grep -h 'seed ' "$out/head.log" | cut -c1-2000
  python3 - "$out/base" "$out/head" <<'EOF'
import itertools, sys
base, head = (open(p, encoding="utf-8").read().splitlines() for p in sys.argv[1:])
differ = [(b, h) for b, h in itertools.zip_longest(base, head) if b != h]
for b, h in differ[:3]:
    print("base:", (b or "")[:600])
    print("PR:  ", (h or "")[:600])
print(f"oute-compara: {max(len(base), len(head))} operações, {len(differ)} diferenças")
EOF
  ;;
carga)
  run "$base" base TestAgainstBaseLoad
  run "$head" head TestAgainstBaseLoad
  echo "oute-carga: 2 textos de 99 KB sobre outro igual e 2 sobre 2.800 parágrafos digitados a dois (com e sem read) e 100 trocas em 200 nós, $(cat "$out/base") s na base, $(cat "$out/head") s no PR"
  ;;
*)
  echo "compara or carga" >&2
  exit 2
  ;;
esac

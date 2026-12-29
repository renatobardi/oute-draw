#!/usr/bin/env bash
# "Contra a base" das listas do workspace (#497): constrói o app da base (OUTE_BASE) e o desta árvore, sobe os
# dois num Postgres descartável, cada um no seu schema, e roda listas.mjs. Na raiz do repositório:
#   OUTE_BASE=<checkout da base> OUTE_SEMENTE=<n> bash scripts/contra-a-base/listas.sh compara|carga
set -euo pipefail
modo="${1:?compara ou carga}"
base="${OUTE_BASE:?pasta com o checkout da base}"
aqui="$PWD"
saida="$(mktemp -d)"
trap 'rm -rf "${saida:?}"' EXIT
constroi() { # <checkout> <binário>
  (cd "$1/web" && npm ci --ignore-scripts --no-audit --no-fund && npm run build) >"$saida/build.log" 2>&1 || { tail -30 "$saida/build.log"; return 1; }
  (cd "$1" && go build -o "$2" ./cmd/oute-draw)
}
constroi "$base" "$saida/base"
constroi "$aqui" "$saida/pr"
oute-postgres --schema draw_base --schema draw_pr -- node "$aqui/scripts/contra-a-base/listas.mjs" "$modo" "$saida/base" "$saida/pr" "$base"

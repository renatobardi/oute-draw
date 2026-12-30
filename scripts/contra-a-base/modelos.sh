#!/usr/bin/env bash
# Prepara a base (OUTE_BASE) e esta árvore e roda modelos.mjs (#421). Na raiz do repositório:
#   OUTE_BASE=<checkout da base> OUTE_SEMENTE=<n> bash scripts/contra-a-base/modelos.sh compara|carga
set -euo pipefail
modo="${1:?compara ou carga}"
base="${OUTE_BASE:?pasta com o checkout da base}"
log="$(mktemp)"
trap 'rm -f "${log:?}"' EXIT
for arvore in "$base" "$PWD"; do
  (cd "$arvore/web" && npm ci --ignore-scripts --no-audit --no-fund && npm run icons && npm run models) >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
done
node scripts/contra-a-base/modelos.mjs "$modo"

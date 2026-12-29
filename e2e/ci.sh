#!/usr/bin/env bash
# PROVA TEMPORÁRIA do workflow (sai antes do merge).
set -euo pipefail
grupos=("03,04,05,06,17,18" "07,08,16" "09,10,11,12,13,14,15")
case "$1" in
  plano) echo 'partes=[1,2,3]' >>"$GITHUB_OUTPUT"; echo "motivo=prova do workflow, rascunho=$RASCUNHO, $(git diff --name-only "$BASE_SHA...$HEAD_SHA" | wc -l) arquivos" >>"$GITHUB_OUTPUT" ;;
  parte)
    docker run -d --name db --network host -e POSTGRES_PASSWORD=e2e postgres:16 >/dev/null
    for _ in $(seq 1 30); do docker exec db pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
    docker run -d --name app --network host -e DRAW_AUTH_MODE=dev -e DRAW_SIGNUP=open -e DRAW_LISTEN=127.0.0.1:8099 \
      -e DRAW_DATABASE_URL=postgres://postgres:e2e@127.0.0.1:5432/postgres "$IMAGEM" >/dev/null
    for _ in $(seq 1 30); do curl -fs http://127.0.0.1:8099/healthz >/dev/null && break; sleep 1; done
    cd e2e/prod; npm ci; npx playwright install --with-deps chromium
    E2E_BASE_URL=http://127.0.0.1:8099 E2E_SUITES="${grupos[$2-1]}" E2E_OUT="$SAIDA" node run.mjs ;;
  resumo) ls -R "$2"; n=$(ls "$2"/e2e-parte-*/resumo.json | wc -l); test "$n" = 3
    cat "$2"/e2e-parte-*/resumo.json; jq -es 'map(.jornadas) | add > 0' "$2"/e2e-parte-*/resumo.json ;;
esac

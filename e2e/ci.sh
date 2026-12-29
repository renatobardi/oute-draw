#!/usr/bin/env bash
# O E2E no CI de cada PR (#604). O workflow .github/workflows/e2e.yml é fino e chama este script; o contrato está no topo dele.
#   plano                 escreve em $GITHUB_OUTPUT `partes=[1,2,3]` (`[]`: nada a rodar) e `motivo=<uma linha>`.
#                         Lê BASE_SHA, HEAD_SHA e RASCUNHO (true ou false; o E2E roda também no rascunho).
#   parte <n> <total>     sobe Postgres novo e o app da imagem $IMAGEM, o proxy de login e o servidor de e-mail do teste, e
#                         roda a parte n do roteiro em e2e/prod. O relatório e o resumo.json ficam em $SAIDA.
#   resumo <pasta>        confere as saídas de todas as partes (uma pasta `e2e-parte-<n>` cada).
# Sem segredo e sem tocar a produção: banco, app, proxy e e-mail são locais e descartáveis; a IA tem uma chave de mentira
# e o app não tem para onde sair (HTTPS_PROXY aponta para uma porta fechada).
# Para rodar fora do CI (sem Docker): E2E_BINARIO=<binário do app> E2E_BANCO_URL=<url de um Postgres com o schema draw> E2E_SEM_INSTALAR=1.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
saida_gh="${GITHUB_OUTPUT:-/dev/stdout}"

plano() {
  local base="${BASE_SHA:-}" head="${HEAD_SHA:-}" partes="${E2E_PARTES:-3}" arquivos="" fora
  [[ "$partes" =~ ^[1-9][0-9]*$ ]] || { echo "E2E_PARTES inválido: $partes" >&2; exit 2; }
  todas="[$(seq -s, 1 "$partes")]"
  # Na dúvida roda: sem as duas pontas, ou sem a lista, o PR conta como mudança do produto.
  if [[ -n "$base" && -n "$head" ]] && arquivos="$(git diff --name-only --no-renames "$base...$head" 2>/dev/null)" && [[ -n "$arquivos" ]]; then
    fora="$(grep -cvE '^(docs/|[^/]+\.md$)' <<<"$arquivos" || true)"
    if [[ "$fora" == 0 ]]; then
      printf 'partes=[]\nmotivo=PR só de documentação (%s arquivo(s), todos em docs/ ou .md na raiz): o produto não mudou, o roteiro não roda\n' "$(wc -l <<<"$arquivos" | tr -d ' ')" >>"$saida_gh"
      return
    fi
    printf 'partes=%s\nmotivo=o PR muda %s arquivo(s) fora de documentação: o roteiro roda em %s partes\n' "$todas" "$fora" "$partes" >>"$saida_gh"
    return
  fi
  printf 'partes=%s\nmotivo=não deu para listar o que o PR muda: o roteiro roda em %s partes\n' "$todas" "$partes" >>"$saida_gh"
}

# Espera um comando dar certo, por no máximo $1 segundos.
espera() {
  local prazo="$1"; shift
  for ((i = 0; i < prazo * 2; i++)); do "$@" >/dev/null 2>&1 && return 0; sleep 0.5; done
  return 1
}

# Verdadeiro quando o Postgres do container já disse duas vezes que aceita conexões (provisório e definitivo) e responde.
pg_pronto() {
  [[ "$(docker logs "$1" 2>&1 | grep -c 'ready to accept connections')" -ge 2 ]] && docker exec "$1" pg_isready -U postgres
}

pids=() containers=() tmp=""
limpa() {
  local p c
  for p in "${pids[@]:-}"; do [[ -n "$p" ]] && kill "$p" 2>/dev/null || true; done
  for c in "${containers[@]:-}"; do [[ -n "$c" ]] && docker rm -f "$c" >/dev/null 2>&1 || true; done
  [[ -n "$tmp" ]] && rm -rf "${tmp:?}"
  return 0
}

aleatorio() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

parte() {
  local n="${1:?parte <n> <total>}" total="${2:?parte <n> <total>}"
  [[ "$n" =~ ^[1-9][0-9]*$ && "$total" =~ ^[1-9][0-9]*$ && "$n" -le "$total" ]] || { echo "parte inválida: $n/$total" >&2; exit 2; }
  : "${SAIDA:?defina SAIDA, a pasta do relatório}"
  [[ -n "${E2E_BINARIO:-}" ]] || : "${IMAGEM:?defina IMAGEM, a imagem do PR já carregada no Docker}"
  mkdir -p "$SAIDA"
  SAIDA="$(cd "$SAIDA" && pwd)"
  cd "$raiz"
  trap limpa EXIT
  local app=$((18000 + n * 10)) proxy=$((18001 + n * 10)) smtp=$((18002 + n * 10)) pg=$((18003 + n * 10))
  local segredo chave prova versao="2026-01-01" banco

  if [[ -z "${E2E_SEM_INSTALAR:-}" ]]; then
    (cd e2e/prod && npm ci --no-audit --no-fund && npx playwright install --with-deps chromium)
  fi
  # A guarda do roteiro e as peças do CI, que não precisam do app.
  [[ -n "${E2E_SEM_TESTES:-}" ]] || (cd e2e/prod && npm test)

  if [[ -n "${E2E_BANCO_URL:-}" ]]; then
    banco="$E2E_BANCO_URL"
  else
    docker run -d --name "e2e-pg-$n" -p "127.0.0.1:$pg:5432" -e POSTGRES_PASSWORD=ci postgres:16 >/dev/null
    containers+=("e2e-pg-$n")
    # A imagem sobe um servidor provisório para criar o banco e o reinicia: o primeiro "pronto" não é o definitivo, e uma
    # conexão feita entre os dois é derrubada (foi o que o app viu no CI). Só vale o segundo.
    espera 90 pg_pronto "e2e-pg-$n" || { echo "o Postgres não ficou pronto" >&2; docker logs "e2e-pg-$n" 2>&1 | tail -20 >&2; exit 1; }
    # Como em produção: um papel comum, dono do schema, sem poder criar outros.
    docker exec "e2e-pg-$n" psql -U postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE app_draw_e2e LOGIN PASSWORD 'e2e'" -c "CREATE SCHEMA draw AUTHORIZATION app_draw_e2e" >/dev/null
    banco="postgres://app_draw_e2e:e2e@127.0.0.1:$pg/postgres"
  fi

  segredo="$(aleatorio 32)"; chave="$(aleatorio 32)"; prova="$(aleatorio 32)"
  local amb=(
    DRAW_LISTEN="127.0.0.1:$app" DRAW_DATABASE_URL="$banco" DRAW_DB_SCHEMA=draw DRAW_SECRET="$segredo" DRAW_SECRET_KEY="$chave"
    DRAW_AUTH_MODE=proxy DRAW_SIGNUP=open DRAW_PUBLIC_URL="http://127.0.0.1:$proxy"
    # Como na produção: o app só acredita no e-mail que chega com a prova do proxy de login.
    DRAW_PROXY_SECRET="$prova"
    # A IA existe, com uma chave de mentira; o app não alcança ninguém de fora, então nenhuma chamada sai.
    OPENROUTER_API_KEY=e2e-sem-chamada-real HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9
    # O e-mail vai para o servidor de e-mail do teste, que só guarda.
    DRAW_SMTP_HOST=127.0.0.1 DRAW_SMTP_PORT="$smtp" DRAW_SMTP_FROM="Draw <draw@exemplo.test>"
    # Termos e privacidade ligados, como na produção: cada conta do roteiro os aceita ao entrar.
    DRAW_LEGAL_VERSION="$versao" DRAW_LEGAL_CONTROLLER="Draw E2E" DRAW_PRIVACY_CONTACT=privacidade@exemplo.test
    DRAW_LEGAL_PROVIDERS="hospedagem=Teste, Brasil; backup=Teste, Brasil; email=Teste, Brasil" DRAW_LEGAL_BACKUP=7/396
    DRAW_SECURITY_CONTACT=seguranca@exemplo.test
  )

  # Os e-mails do teste ficam fora da saída: ela vira artefato, e o de um convite leva o link dele.
  tmp="$(mktemp -d)"
  node e2e/prod/lib/smtp.mjs "$smtp" "$tmp/emails.jsonl" >"$SAIDA/smtp.log" 2>&1 & pids+=($!)
  if [[ -n "${E2E_BINARIO:-}" ]]; then
    env "${amb[@]}" "$E2E_BINARIO" >"$SAIDA/app.log" 2>&1 & pids+=($!)
  else
    local args=(--name "e2e-app-$n" --network host --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:size=64m)
    for v in "${amb[@]}"; do args+=(-e "$v"); done
    docker run -d "${args[@]}" "$IMAGEM" >/dev/null
    containers+=("e2e-app-$n")
  fi
  espera "${E2E_ESPERA_APP:-60}" curl -fsS "http://127.0.0.1:$app/healthz" || { echo "o app não subiu" >&2; [[ -n "${E2E_BINARIO:-}" ]] || docker logs "e2e-app-$n" >"$SAIDA/app.log" 2>&1 || true; tail -30 "$SAIDA/app.log" >&2 || true; exit 1; }
  # Sem isto o login de verdade seria provado contra um app que acredita em qualquer um.
  [[ "$(curl -s -o /dev/null -w '%{http_code}' -H 'X-Forwarded-Email: intruso@exemplo.test' "http://127.0.0.1:$app/api/me")" == 401 ]] ||
    { echo "o app aceitou uma identidade sem a prova do proxy (DRAW_PROXY_SECRET)" >&2; exit 1; }
  DRAW_PROXY_SECRET="$prova" node e2e/prod/lib/proxy.mjs "$proxy" "$app" >"$SAIDA/proxy.log" 2>&1 & pids+=($!)
  espera 20 curl -fsS "http://127.0.0.1:$proxy/ping" || { echo "o proxy do teste não subiu" >&2; exit 1; }

  # Se o roteiro falha, o resumo.json e o relatório (com a captura da falha) saem do mesmo jeito.
  local codigo=0
  (
    cd e2e/prod
    E2E_BASE_URL="http://127.0.0.1:$proxy" E2E_IDENTITY_EMAIL="ana-e2e@exemplo.test" E2E_LEGAL_VERSION="$versao" \
      E2E_EMAIL_FILE="$tmp/emails.jsonl" E2E_OUT="$SAIDA" E2E_PARTE="$n/$total" E2E_SUITES= \
      node run.mjs
  ) || codigo=$?
  # O que o app e o proxy disseram, para quem investigar uma falha (sem segredo: o log do app só tem ids).
  [[ -n "${E2E_BINARIO:-}" ]] || docker logs "e2e-app-$n" >"$SAIDA/app.log" 2>&1 || true
  return "$codigo"
}

resumo() {
  local pasta
  pasta="$(cd "${1:?resumo <pasta>}" && pwd)"
  cd "$raiz"
  LISTA="$(mktemp)"
  trap 'rm -f "${LISTA:?}"' EXIT
  (cd e2e/prod && node run.mjs --listar) >"$LISTA"
  node e2e/prod/lib/resumo.mjs "$pasta" "$LISTA" e2e/prod/ci-puladas.json
}

case "${1:-}" in
  plano) plano ;;
  parte) shift; parte "$@" ;;
  resumo) shift; resumo "$@" ;;
  *) echo "uso: ci.sh plano | parte <n> <total> | resumo <pasta>" >&2; exit 2 ;;
esac

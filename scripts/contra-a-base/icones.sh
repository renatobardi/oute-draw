#!/usr/bin/env bash
# "Contra a base" do pintor de ícones (#398): compila icones/main.go na base (OUTE_BASE) e nesta árvore e compara o que
# as duas pintam dos mesmos arquivos. Não usa rede nem banco. Na raiz do repositório:
#   OUTE_BASE=<checkout da base> OUTE_SEMENTE=<n> bash scripts/contra-a-base/icones.sh compara|carga
set -euo pipefail
modo="${1:?compara ou carga}"
base="${OUTE_BASE:?pasta com o checkout da base}"
aqui="$PWD"
saida="$(mktemp -d)"
# Uma pasta nova na base, com nome próprio: a base pode já ter o programa versionado, e nele não se mexe.
copia="$(mktemp -d "${base:?}/oute-contra-a-base.XXXXXX")"
trap 'rm -rf "${saida:?}" "${copia:?}"' EXIT
cp "$aqui/scripts/contra-a-base/icones/main.go" "$copia/main.go"
(cd "$base" && go build -o "$saida/base" "./${copia##*/}")
(cd "$aqui" && go build -o "$saida/pr" ./scripts/contra-a-base/icones)
case "$modo" in
  compara)
    n=1000
    "$saida/pr" gera "${OUTE_SEMENTE:-1}" "$n" >"$saida/entradas"
    "$saida/base" pinta <"$saida/entradas" >"$saida/base.txt" 2>"$saida/base.log"
    "$saida/pr" pinta <"$saida/entradas" >"$saida/pr.txt" 2>"$saida/pr.log"
    feitas="$(wc -l <"$saida/pr.txt")"
    [ "$feitas" -eq "$n" ] && [ "$(wc -l <"$saida/base.txt")" -eq "$n" ] || { echo "icones: faltou resultado" >&2; exit 1; }
    diferentes="$(paste -d '|' "$saida/base.txt" "$saida/pr.txt" | awk -F '|' '$1 != $2 {print NR": "$0}')"
    [ -z "$diferentes" ] || head -5 <<<"$diferentes"
    echo "pintadas sem erro pelos dois caminhos: $(grep -vc erro "$saida/pr.txt")"
    echo "oute-compara: $n operações, $(grep -c . <<<"$diferentes" || true) diferenças"
    ;;
  carga)
    pior_base=0 pior_pr=0 tamanho=0
    for caso in transparente comum classes style; do
      read -r bytes b < <("$saida/base" carga "$caso")
      read -r bytes p < <("$saida/pr" carga "$caso")
      echo "$caso: $bytes bytes, base $b s, PR $p s"
      if awk -v a="$p" -v b="$pior_pr" 'BEGIN{exit !(a>b)}'; then pior_base="$b" pior_pr="$p" tamanho="$bytes"; fi
    done
    echo "oute-carga: $tamanho bytes, $pior_base s na base, $pior_pr s no PR"
    ;;
  *) echo "uso: $0 compara|carga" >&2; exit 2 ;;
esac

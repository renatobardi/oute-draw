#!/usr/bin/env bash
# Confere no Firefox o que o servidor desenha: a cor de uma imagem com perfil, a rotação
# EXIF de um JPEG e a largura do texto. Uso: scripts/browser-check/run.sh colour-text|text-svg|turn|jpeg-colour
# Precisa do Firefox (DRAW_FIREFOX, padrão /opt/oute/firefox/firefox), de python3 e do Go.
# jpeg-colour compara a cor do JPEG que o servidor escreve de novo com a do arquivo de origem.
# Para colour-text e text-svg, as fontes woff2 do app (web/node_modules, depois de `npm ci` em web/) vão para a pasta de trabalho.
set -euo pipefail

page="${1:?uso: run.sh colour-text|text-svg|turn|jpeg-colour}"
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
firefox="${DRAW_FIREFOX:-/opt/oute/firefox/firefox}"
work="$(mktemp -d)"
server_pid=""
firefox_pid=""

cleanup() {
	[ -z "$firefox_pid" ] || kill "$firefox_pid" 2>/dev/null || true
	[ -z "$server_pid" ] || kill "$server_pid" 2>/dev/null || true
	rm -rf "${work:?}"
	return 0
}
trap cleanup EXIT

echo "1/4: gera os arquivos em $work"
(cd "$repo" && DRAW_BROWSER_FIXTURES="$work" go test ./internal/render -run 'TestWrite' -count=1 >/dev/null)
modules="$repo/web/node_modules"
if [ "$page" != "turn" ] && [ "$page" != "jpeg-colour" ]; then
	cp "$modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2" "$work/inter.woff2"
	cp "$modules/@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff2" "$work/hand.woff2"
	cp "$modules/@excalidraw/excalidraw/dist/prod/fonts/Cascadia/CascadiaCode-Regular.woff2" "$work/mono.woff2"
fi
cp "$here/$page.html" "$work/page.html"

echo "2/4: sobe o servidor local"
port=$((20000 + RANDOM % 10000))
scheme=http # só a máquina local
python3 "$here/serve.py" "$work" "$port" &
server_pid=$!
sleep 1

echo "3/4: abre o Firefox"
mkdir -p "$work/profile"
cat >"$work/profile/user.js" <<'PREFS'
user_pref("gfx.color_management.mode", 2);
user_pref("gfx.color_management.enablev4", false);
user_pref("browser.shell.checkDefaultBrowser", false);
PREFS
"$firefox" --headless --no-remote --profile "$work/profile" "$scheme://127.0.0.1:$port/page.html" >/dev/null 2>&1 &
firefox_pid=$!
for _ in $(seq 1 60); do
	[ -f "$work/result.json" ] && break
	sleep 1
done

echo "4/4: resultado"
cat "$work/result.json"
echo

#!/usr/bin/env bash
# Cria 200 ícones de teste (`time-000` a `time-199`) num app local em modo dev, para os scripts de
# conferência no navegador que usam a Biblioteca. Uso: DRAW_URL=<endereço do app> scripts/browser-check/semear-icones.sh
set -euo pipefail

scheme=http # só a máquina local
base="${DRAW_URL:-$scheme://127.0.0.1:8099}"
ns="$scheme://www.w3.org/2000/svg"
echo "1/2: confere o app em $base"
curl -fsS -o /dev/null "$base/api/icons"

echo "2/2: envia 200 ícones"
codes=""
for i in $(seq -w 0 199); do
	hue=$(((10#$i * 37) % 360))
	radius=$((8 + 10#$i % 14))
	svg="<svg xmlns='$ns' viewBox='0 0 64 64'><rect x='6' y='6' width='52' height='52' rx='10' fill='hsl($hue,60%,50%)'/><circle cx='32' cy='32' r='$radius' fill='white'/></svg>"
	codes="$codes $(curl -sS -o /dev/null -w '%{http_code}' -X POST "$base/api/icons" -H 'Content-Type: application/json' -d "{\"name\":\"time-$i\",\"svg\":\"$svg\"}")"
done
echo "respostas:$(echo "$codes" | tr ' ' '\n' | sort | uniq -c | tr '\n' ' ')"

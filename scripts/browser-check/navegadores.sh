#!/usr/bin/env bash
# Prepara o Chromium, o WebKit e o Firefox do Playwright para os roteiros de scripts/browser-check (#501),
# numa pasta fora do repositório e sem root.
#
# Uso: scripts/browser-check/navegadores.sh [--so-verificar]
#      source "$NAV_DIR/env.sh"       (o script imprime o caminho no fim)
#      BROWSER=webkit PLAYWRIGHT_EXECUTABLE="$NAV_WEBKIT" node scripts/browser-check/seta-presa-ao-no.mjs
#
# O que faz, sem root:
#  1. instala `playwright-core` (versão fixa) em $NAV_DIR e baixa os três navegadores dele;
#  2. abre cada um como o Playwright abriria. O que abre sozinho não precisa de mais nada (fica com `NAV_*` vazio);
#     só para os outros seguem os passos abaixo;
#  3. roda `ldd` nos executáveis e, para cada biblioteca que falta (`libgbm`, `libgles2`, GStreamer, WPE…),
#     baixa o `.deb` do espelho do Ubuntu, extrai em $NAV_DIR/root (sem instalar nada no sistema) e repete
#     até o `ldd` não achar mais nada faltando;
#  4. escreve `chromium.sh` e `webkit.sh` (lançadores que apontam `LD_LIBRARY_PATH` e, no WebKit,
#     `EGL_PLATFORM=surfaceless` para o `MiniBrowser` WPE) e `env.sh` (`PLAYWRIGHT_CORE`, `NAV_CHROMIUM`,
#     `NAV_WEBKIT`, `NAV_FIREFOX` e a função `navegador`).
# Com root (`id -u` = 0), para o que não abriu sozinho o script chama antes `playwright install-deps`, que usa o
# `apt` do sistema (o mesmo que o `.github/workflows/e2e-producao.yml` faz com `install --with-deps`).
#
# Variáveis: NAV_DIR (padrão ~/.cache/oute-navegadores), NAV_PLAYWRIGHT (padrão 1.66.1),
# NAV_MIRROR (espelho do Ubuntu; padrão ports.ubuntu.com no arm64 e archive.ubuntu.com no x86_64),
# NAV_PREPARAR_TUDO=1 (prepara os três mesmo que abram sozinhos).
# Idempotente: o que já está na pasta não se baixa de novo. `--so-verificar` não baixa nada: abre os navegadores, roda o `ldd`
# e diz o que falta; sai 2 se falta biblioteca ou se algum navegador não abre. Não toca em nada fora de $NAV_DIR, do cache do Playwright (~/.cache/ms-playwright) e do cache do npm.
# Cadeia conferida antes de extrair um .deb (#511): a assinatura do `InRelease` de cada pocket, com `gpgv` e o
# chaveiro do Ubuntu; o SHA256 de cada `Packages.gz` e do `Contents` contra o `InRelease`, também quando vêm do
# cache; o SHA256 do .deb contra o `Packages`. Sem `gpgv` ou sem o chaveiro, o script falha. NAV_MIRROR tem de ser https://.
set -euo pipefail

NAV_DIR="${NAV_DIR:-$HOME/.cache/oute-navegadores}"
NAV_PLAYWRIGHT="${NAV_PLAYWRIGHT:-1.66.1}"
so_verificar=0
case "${1:-}" in
"") ;;
--so-verificar) so_verificar=1 ;;
*)
	echo "uso: navegadores.sh [--so-verificar]" >&2
	exit 2
	;;
esac

passo() {
	local msg="$*"
	echo "==> $msg"
	return 0
}
falha() {
	local msg="$*"
	echo "navegadores.sh: $msg" >&2
	exit 1
	return 1
}

for cmd in node npm curl dpkg-deb gzip awk ldd sha256sum timeout; do
	command -v "$cmd" >/dev/null || falha "falta o comando '$cmd'"
done

case "$(uname -m)" in
aarch64 | arm64)
	deb_arch=arm64
	mirror_padrao=https://ports.ubuntu.com/ubuntu-ports
	triplet=aarch64-linux-gnu
	;;
x86_64 | amd64)
	deb_arch=amd64
	mirror_padrao=https://archive.ubuntu.com/ubuntu
	triplet=x86_64-linux-gnu
	;;
*) falha "arquitetura $(uname -m) não prevista (só arm64 e x86_64)" ;;
esac
NAV_MIRROR="${NAV_MIRROR:-$mirror_padrao}"
case "$NAV_MIRROR" in
https://*) ;;
*) falha "NAV_MIRROR tem de começar com https:// (os .deb entram no navegador; recebido: $NAV_MIRROR)" ;;
esac
# shellcheck disable=SC1091
codename="${NAV_CODENAME:-$(. /etc/os-release && echo "${VERSION_CODENAME:-}")}"
[ -n "$codename" ] || falha "sem VERSION_CODENAME em /etc/os-release; passe NAV_CODENAME"

case "$NAV_DIR" in
/*) ;;
*) falha "NAV_DIR tem de ser um caminho absoluto (recebido: $NAV_DIR)" ;;
esac
mkdir -p "$NAV_DIR"
cd "$NAV_DIR"
root="$NAV_DIR/root"
libdir="$root/usr/lib/$triplet"
cache="$NAV_DIR/cache"
mkdir -p "$root" "$cache"

core="$NAV_DIR/node_modules/playwright-core"
if [ "$so_verificar" = 0 ]; then
	passo "1/4: playwright-core $NAV_PLAYWRIGHT em $NAV_DIR"
	if [ ! -f "$core/package.json" ] || ! grep -q "\"version\": \"$NAV_PLAYWRIGHT\"" "$core/package.json"; then
		npm install --ignore-scripts --no-save --no-audit --no-fund --prefix "$NAV_DIR" "playwright-core@$NAV_PLAYWRIGHT" >/dev/null
	fi
	passo "baixando os navegadores do Playwright"
	PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 node "$core/cli.js" install chromium webkit firefox
fi
[ -f "$core/package.json" ] || falha "sem playwright-core em $NAV_DIR (rode sem --so-verificar)"

# abre <motor> [executável]: o navegador abre e tira uma foto? Sem executável, é o do Playwright, sem nada daqui.
# O erro fica em $NAV_DIR/abrir-<motor>.log.
abre() {
	local motor="$1" exe="${2:-}" log="$NAV_DIR/abrir-$1.log" rc=0
	timeout 120 node -e '
const pw = require(process.argv[1]);
(async () => {
  const exe = process.argv[3];
  const b = await pw[process.argv[2]].launch(exe ? { executablePath: exe } : {});
  const p = await b.newPage();
  await p.setContent("<p>ok</p>");
  await p.screenshot();
  await b.close();
})().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
' "$core" "$motor" "$exe" >"$log" 2>&1 || rc=$?
	[ "$rc" != 124 ] || echo "sem resposta em 120 s" >>"$log"
	return "$rc"
}
# erro_de <motor>: o começo do erro da última abertura e onde ele está inteiro
erro_de() {
	local log="$NAV_DIR/abrir-$1.log"
	awk 'NF { print "    " $0; if (++n == 5) exit }' "$log"
	echo "    (erro inteiro em $log)"
	return 0
}
# quais_preparar <motor…>: dos motores dados, os que não abrem sozinhos (todos com NAV_PREPARAR_TUDO=1)
quais_preparar() {
	local motor
	for motor in "$@"; do
		if [ "${NAV_PREPARAR_TUDO:-0}" = 1 ]; then
			echo "$motor"
		elif abre "$motor"; then
			echo "$motor abre sozinho" >&2
		else
			{
				echo "$motor não abre sozinho:"
				erro_de "$motor"
			} >&2
			echo "$motor"
		fi
	done
	return 0
}
# precisa <motor>: está na lista dos que este script prepara?
precisa() {
	local motor="$1"
	case " $preparar " in
	*" $motor "*) return 0 ;;
	esac
	return 1
}

passo "2/4: vendo quais navegadores abrem sozinhos"
preparar="$(quais_preparar chromium webkit firefox | tr '\n' ' ')"
if [ "$so_verificar" = 0 ] && [ "$(id -u)" = 0 ] && [ -n "$preparar" ]; then
	passo "com root: playwright install-deps $preparar"
	# shellcheck disable=SC2086
	node "$core/cli.js" install-deps $preparar
	# shellcheck disable=SC2086
	preparar="$(quais_preparar $preparar | tr '\n' ' ')"
fi
echo "a preparar: ${preparar:-nenhum}"

browsers="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
achar() { # achar <padrão glob de find> -> o caminho da maior versão
	local padrao="$1"
	find "$browsers" -path "$padrao" -type f 2>/dev/null | sort -V | tail -n 1
	return 0
}
chrome="" webkit_bin="" webkit_dir="" firefox_bin=""
if precisa chromium; then
	chrome="$(achar '*/chromium-*/chrome-linux*/chrome')"
	[ -n "$chrome" ] || falha "Chromium não achado em $browsers"
	echo "chromium: $chrome"
fi
if precisa webkit; then
	webkit_bin="$(achar '*/webkit-*/minibrowser-wpe/bin/MiniBrowser')"
	[ -n "$webkit_bin" ] || falha "WebKit (minibrowser-wpe) não achado em $browsers; só há MiniBrowser WPE no arm64 e no x86_64 do Playwright $NAV_PLAYWRIGHT"
	webkit_dir="$(dirname "$(dirname "$webkit_bin")")"
	echo "webkit:   $webkit_bin"
fi
if precisa firefox; then
	firefox_bin="$(achar '*/firefox-*/firefox/firefox')"
	[ -n "$firefox_bin" ] || falha "Firefox não achado em $browsers"
	echo "firefox:  $firefox_bin"
fi

# Tudo que o ldd precisa ver: os executáveis e as bibliotecas que vêm junto do WebKit.
alvos() {
	local f
	for f in "$chrome" "$firefox_bin"; do
		[ -f "$f" ] && echo "$f"
	done
	if precisa webkit; then
		for f in "$webkit_bin" "$webkit_dir"/bin/WPE*Process "$webkit_dir"/lib/lib*.so* "$webkit_dir"/sys/lib/lib*.so* \
			"$libdir"/dri/*_dri.so "$libdir"/libEGL_mesa.so* "$libdir"/libgbm.so.1; do
			[ -f "$f" ] && echo "$f"
		done
	fi
	return 0
}
path_libs() { echo "$libdir:$root/usr/lib"; return 0; }
# O MiniBrowser traz bibliotecas em lib/ e, no x86_64, em sys/lib/ (libjxl etc.), como faz o lançador dele.
path_libs_webkit() { echo "$(path_libs):$webkit_dir/lib:$webkit_dir/sys/lib"; return 0; }
faltando() { # sonames que o ldd não resolve com $root no caminho
	local f caminho
	while IFS= read -r f; do
		caminho="$(path_libs)"
		[[ -n "$webkit_dir" && "$f" == "$webkit_dir"/* ]] && caminho="$(path_libs_webkit)"
		LD_LIBRARY_PATH="$caminho" ldd "$f" 2>/dev/null || true
	done < <(alvos) | awk '/not found/ {print $1}' | sort -u
	return 0
}

if [ "$so_verificar" = 1 ]; then
	passo "3/4: bibliotecas que faltam (só verificar)"
	f="$(faltando)"
	[ -z "$f" ] || echo "$f"
	# O ldd não vê o que o navegador abre com dlopen: quem não abre sozinho tem de abrir pelo que o env.sh usaria.
	fechados=""
	for motor in $preparar; do
		case "$motor" in
		firefox) exe="$firefox_bin" ;;
		*) exe="$NAV_DIR/$motor.sh" ;;
		esac
		[ -x "$exe" ] || exe=""
		if ! abre "$motor" "$exe"; then
			echo "$motor não abre${exe:+ por $exe}:"
			erro_de "$motor"
			fechados="$fechados $motor"
		fi
	done
	if [ -n "$f$fechados" ]; then
		exit 2
	fi
	echo "nada falta"
	exit 0
fi

baixar() { # baixar <url> <arquivo>: só se ainda não está no cache
	local url="$1" out="$2"
	[ -s "$out" ] && return 0
	curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 -m 600 -o "$out.tmp" "$url" || { rm -f "${out:?}.tmp"; return 1; }
	mv "$out.tmp" "$out"
	return 0
}

# --- Índices do Ubuntu, conferidos a cada execução (#511) ---
chaveiro=/usr/share/keyrings/ubuntu-archive-keyring.gpg

# conferir_inrelease <pocket>: baixa o InRelease (se não está no cache), confere a assinatura e deixa em
# $cache/Release.<pocket> só o texto assinado.
conferir_inrelease() {
	local pocket="$1" in="$cache/InRelease.$1" out="$cache/Release.$1"
	if [ ! -s "$in" ]; then
		# InRelease novo: os índices guardados são de antes dele, e se baixam de novo.
		rm -f "$cache/P-$pocket-main.gz" "$cache/P-$pocket-universe.gz"
		[ "$pocket" = "$codename" ] && rm -f "${contents:?}"
		baixar "$NAV_MIRROR/dists/$pocket/InRelease" "$in" || falha "InRelease não baixou de $NAV_MIRROR ($pocket); use NAV_MIRROR=… com outro espelho"
	fi
	rm -f "${out:?}"
	if ! gpgv --keyring "$chaveiro" --output "$out" "$in" >"$cache/gpgv.log" 2>&1; then
		cat "$cache/gpgv.log" >&2
		rm -f "${in:?}" "${out:?}"
		falha "a assinatura do InRelease de $pocket não confere com $chaveiro; o arquivo foi apagado do cache"
	fi
	# Um espelho não pode entregar o InRelease assinado de outro pocket no lugar deste.
	if ! grep -qx "Suite: $pocket" "$out"; then
		rm -f "${in:?}" "${out:?}"
		falha "o InRelease baixado para $pocket é de outro pocket; o arquivo foi apagado do cache"
	fi
	return 0
}
# conferir_indice <pocket> <caminho no InRelease> <arquivo>: baixa se preciso e confere o SHA256, sempre
conferir_indice() {
	local pocket="$1" caminho="$2" out="$3" sha veio base dir=""
	sha="$(awk -v c="$caminho" '/^[^ ]/ { s = ($1 == "SHA256:"); next } s && $3 == c { print $1 }' "$cache/Release.$pocket")"
	[ -n "$sha" ] || falha "o InRelease de $pocket não traz SHA256 para $caminho; não uso sem conferir"
	base="$NAV_MIRROR/dists/$pocket"
	case "$caminho" in */*) dir="/${caminho%/*}" ;; esac
	# by-hash entrega a versão que este InRelease assina, mesmo que o espelho já tenha uma mais nova.
	[ -s "$out" ] || baixar "$base$dir/by-hash/SHA256/$sha" "$out" 2>/dev/null || baixar "$base/$caminho" "$out" ||
		falha "índice não baixou: $base/$caminho (apague $cache/InRelease.* ou use NAV_MIRROR=… com outro espelho)"
	veio="$(sha256sum "$out" | awk '{print $1}')"
	if [ "$veio" != "$sha" ]; then
		rm -f "${out:?}"
		falha "SHA256 de $caminho ($pocket) não confere com o InRelease (esperado $sha, veio $veio); o arquivo foi apagado do cache"
	fi
	return 0
}

# preparar_indices: InRelease -> Packages.gz e Contents conferidos -> $indice, refeito a cada execução
preparar_indices() {
	local pocket comp
	command -v gpgv >/dev/null || falha "falta o comando 'gpgv' (pacote gpgv): sem ele não há como conferir a assinatura do Ubuntu"
	[ -r "$chaveiro" ] || falha "falta o chaveiro $chaveiro (pacote ubuntu-keyring): sem ele não há como conferir a assinatura do Ubuntu"
	: >"$indice.tmp"
	for pocket in "$codename" "$codename-updates" "$codename-security"; do
		conferir_inrelease "$pocket"
		for comp in main universe; do
			conferir_indice "$pocket" "$comp/binary-$deb_arch/Packages.gz" "$cache/P-$pocket-$comp.gz"
			gzip -dc "$cache/P-$pocket-$comp.gz" >>"$indice.tmp"
		done
	done
	mv "$indice.tmp" "$indice"
	conferir_indice "$codename" "Contents-$deb_arch.gz" "$contents"
	echo "  índices conferidos contra o InRelease assinado ($codename, -updates, -security)"
	return 0
}
indice="$cache/Packages.$codename.$deb_arch"
contents="$cache/Contents.$codename.$deb_arch.gz"
passo "3/4: bibliotecas do sistema que faltam (.deb de $NAV_MIRROR, $codename, $deb_arch; extraídos em $root)"
extras=""
# O que o ldd não vê, porque o navegador abre com dlopen: o EGL do Mesa e os drivers de software que o
# `EGL_PLATFORM=surfaceless` do WebKit sem tela usa (sem eles: "Could not create EGL display").
# Com root, o `install-deps` já instalou o que o sistema precisa e esta lista não se aplica.
if precisa webkit && [ "$(id -u)" != 0 ]; then
	extras="libegl-mesa0 libgl1-mesa-dri mesa-libgallium libgles2 libgbm1"
fi
# Nada a extrair: nem índice se baixa.
if [ -n "$extras" ] || [ -n "$(faltando)" ]; then
	preparar_indices
fi

# soname -> nomes de pacote que o trazem, do mais provável ao menos: seção `libs/` e nome que começa pelo
# nome da biblioteca (libgbm.so.1 -> libgbm1) vêm antes; pacote `-dev` fica de fora.
pacotes_de() {
	local so="$1"
	gzip -dc "$contents" | awk -v so="$so" -F'[ \t]+' '
		BEGIN { stem = so; sub(/\.so.*/, "", stem) }
		{ n = split($1, p, "/"); if (p[n] != so) next
		  split($2, c, ",")
		  for (i in c) { m = split(c[i], q, "/"); nome = q[m]
		    if (nome ~ /-dev$/) continue
		    nota = (c[i] ~ /^libs\//) ? 0 : 1
		    if (index(nome, stem) != 1) nota += 2
		    print nota, nome } }' | sort -n | awk '!v[$2]++ {print $2}'
	return 0
}
# pacote -> "caminho-do-.deb SHA256" (a última versão do índice, que traz os pockets na ordem release, updates, security)
arquivo_de() {
	local pkg="$1"
	awk -v pkg="$pkg" '
		$1 == "Package:" { atual = ($2 == pkg) }
		$1 == "Package:" && atual { f = ""; h = "" }
		atual && $1 == "Filename:" { f = $2 }
		atual && $1 == "SHA256:" { h = $2 }
		END { if (f != "") print f, h }' "$indice"
	return 0
}

# instalar_so <soname>: baixa e extrai o pacote que traz a biblioteca
instalar_so() {
	local so="$1" pkg="" cand
	while IFS= read -r cand; do
		if [ -n "$(arquivo_de "$cand")" ]; then
			pkg="$cand"
			break
		fi
	done < <(pacotes_de "$so")
	[ -n "$pkg" ] || falha "nenhum pacote do Ubuntu $codename/$deb_arch (no índice) traz $so; instale-o à mão ou rode como root"
	echo "  $so <- $pkg"
	instalar_pacote "$pkg"
	return 0
}
# instalar_pacote <nome>: baixa o .deb do espelho e extrai em $root
instalar_pacote() {
	local pkg="$1" rel sha deb esperado
	read -r rel sha <<<"$(arquivo_de "$pkg")"
	[ -n "$rel" ] || falha "pacote $pkg fora do índice de $codename/$deb_arch"
	deb="$cache/$(basename "$rel")"
	baixar "$NAV_MIRROR/$rel" "$deb" || falha "não baixou $NAV_MIRROR/$rel (pacote $pkg); veja 'Quando um pacote não baixa' no README"
	[ -n "$sha" ] || falha "o índice não traz SHA256 para $pkg; não extraio sem conferir"
	esperado="$(sha256sum "$deb" | awk '{print $1}')"
	if [ "$esperado" != "$sha" ]; then
		rm -f "${deb:?}"
		falha "SHA256 de $pkg não confere com o índice (esperado $sha, veio $esperado); o arquivo foi apagado do cache"
	fi
	dpkg-deb -x "$deb" "$root"
	return 0
}

for pkg in $extras; do
	echo "  extra <- $pkg"
	instalar_pacote "$pkg"
done

rodada=0
while :; do
	rodada=$((rodada + 1))
	[ "$rodada" -le 12 ] || falha "ainda falta biblioteca depois de 12 rodadas: $(faltando | tr '\n' ' ')"
	lista="$(faltando)"
	[ -n "$lista" ] || break
	echo "rodada $rodada, faltam: $(echo "$lista" | tr '\n' ' ')"
	while IFS= read -r so; do
		instalar_so "$so"
	done <<<"$lista"
done
echo "nada mais falta"

passo "4/4: lançadores e env.sh em $NAV_DIR"
# Vazio = o navegador abre sozinho e os roteiros não passam executável.
nav_chromium="" nav_webkit=""
if precisa chromium; then
	nav_chromium="$NAV_DIR/chromium.sh"
	cat >"$nav_chromium" <<SH
#!/usr/bin/env bash
export LD_LIBRARY_PATH="$(path_libs)\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "$chrome" "\$@"
SH
	chmod 0755 "$nav_chromium"
fi
if precisa webkit; then
	nav_webkit="$NAV_DIR/webkit.sh"
	cat >"$nav_webkit" <<SH
#!/usr/bin/env bash
export LD_LIBRARY_PATH="$(path_libs_webkit)\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export EGL_PLATFORM=surfaceless
export WEBKIT_DISABLE_COMPOSITING_MODE=1
export WEBKIT_EXEC_PATH="$webkit_dir/bin"
export WEBKIT_INJECTED_BUNDLE_PATH="$webkit_dir/lib"
export __EGL_VENDOR_LIBRARY_FILENAMES="$root/usr/share/glvnd/egl_vendor.d/50_mesa.json"
export LIBGL_DRIVERS_PATH="$libdir/dri"
export GBM_BACKENDS_PATH="$libdir/gbm"
exec "$webkit_bin" "\$@"
SH
	chmod 0755 "$nav_webkit"
fi
cat >"$NAV_DIR/env.sh" <<SH
# Gerado por scripts/browser-check/navegadores.sh. Uso: source este arquivo.
export PLAYWRIGHT_CORE="$core"
export NAV_CHROMIUM="$nav_chromium"
export NAV_WEBKIT="$nav_webkit"
export NAV_FIREFOX="$firefox_bin"
# navegador firefox|chromium|webkit <comando…>: roda o comando com BROWSER e PLAYWRIGHT_EXECUTABLE do navegador.
navegador() {
	local qual="\$1"
	shift
	case "\$qual" in
	chromium) PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 BROWSER=chromium PLAYWRIGHT_EXECUTABLE="\$NAV_CHROMIUM" "\$@" ;;
	webkit) PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 BROWSER=webkit PLAYWRIGHT_EXECUTABLE="\$NAV_WEBKIT" "\$@" ;;
	firefox) PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 BROWSER=firefox PLAYWRIGHT_EXECUTABLE="\$NAV_FIREFOX" "\$@" ;;
	*) echo "navegador: use firefox, chromium ou webkit" >&2; return 2 ;;
	esac
	return \$?
}
SH
echo
echo "pronto. Versões:"
node -e '
const { chromium, webkit, firefox } = require(process.argv[1]);
(async () => {
  for (const [nome, motor, exe] of [["chromium", chromium, process.argv[2]], ["webkit", webkit, process.argv[3]], ["firefox", firefox, process.argv[4]]]) {
    try {
      const b = await motor.launch(exe ? { executablePath: exe } : {});
      console.log(nome + " " + b.version());
      await b.close();
    } catch (e) {
      console.log(nome + " NÃO ABRIU: " + String(e.message).split("\n")[0]);
      process.exitCode = 1;
    }
  }
})();
' "$core" "$nav_chromium" "$nav_webkit" "$firefox_bin"
echo
echo "Para usar:  source $NAV_DIR/env.sh && navegador webkit node scripts/browser-check/seta-presa-ao-no.mjs"

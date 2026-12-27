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
#  2. roda `ldd` nos executáveis e, para cada biblioteca que falta (`libgbm`, `libgles2`, GStreamer, WPE…),
#     baixa o `.deb` do espelho do Ubuntu, extrai em $NAV_DIR/root (sem instalar nada no sistema) e repete
#     até o `ldd` não achar mais nada faltando;
#  3. escreve `chromium.sh` e `webkit.sh` (lançadores que apontam `LD_LIBRARY_PATH` e, no WebKit,
#     `EGL_PLATFORM=surfaceless` para o `MiniBrowser` WPE) e `env.sh` (`PLAYWRIGHT_CORE`, `NAV_CHROMIUM`,
#     `NAV_WEBKIT`, `NAV_FIREFOX` e a função `navegador`).
# Com root (`id -u` = 0) o caminho é o do `.github/workflows/e2e-producao.yml`:
# `playwright install --with-deps chromium webkit`, que usa o `apt` do sistema.
#
# Variáveis: NAV_DIR (padrão ~/.cache/oute-navegadores), NAV_PLAYWRIGHT (padrão 1.66.1),
# NAV_MIRROR (espelho do Ubuntu; padrão ports.ubuntu.com no arm64 e archive.ubuntu.com no x86_64).
# Idempotente: o que já está na pasta não se baixa de novo. `--so-verificar` não baixa nada: só roda o `ldd`
# e diz o que falta. Não toca em nada fora de $NAV_DIR, do cache do Playwright (~/.cache/ms-playwright) e do cache do npm.
# Cada .deb é conferido contra o SHA256 do índice `Packages` antes de extrair; NAV_MIRROR tem de ser https://.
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

for cmd in node npm curl dpkg-deb gzip awk ldd sha256sum; do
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
	if [ "$(id -u)" = 0 ]; then
		passo "com root: playwright install --with-deps"
		node "$core/cli.js" install --with-deps chromium webkit firefox
	else
		passo "baixando os navegadores do Playwright (cache ~/.cache/ms-playwright)"
		PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 node "$core/cli.js" install chromium webkit firefox
	fi
fi
[ -f "$core/package.json" ] || falha "sem playwright-core em $NAV_DIR (rode sem --so-verificar)"

passo "2/4: achando os executáveis"
browsers="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
achar() { # achar <padrão glob de find> -> primeiro caminho, ordenado
	local padrao="$1"
	find "$browsers" -path "$padrao" -type f 2>/dev/null | sort | tail -n 1
	return 0
}
chrome="$(achar '*/chromium-*/chrome-linux*/chrome')"
webkit_bin="$(achar '*/webkit-*/minibrowser-wpe/bin/MiniBrowser')"
firefox_bin="$(achar '*/firefox-*/firefox/firefox')"
[ -n "$chrome" ] || falha "Chromium não achado em $browsers"
[ -n "$webkit_bin" ] || falha "WebKit (minibrowser-wpe) não achado em $browsers; só há MiniBrowser WPE no arm64 e no x86_64 do Playwright $NAV_PLAYWRIGHT"
[ -n "$firefox_bin" ] || falha "Firefox não achado em $browsers"
webkit_dir="$(dirname "$(dirname "$webkit_bin")")"
echo "chromium: $chrome"
echo "webkit:   $webkit_bin"
echo "firefox:  $firefox_bin"

# Tudo que o ldd precisa ver: os executáveis e as bibliotecas que vêm junto do WebKit.
alvos() {
	local f
	for f in "$chrome" "$webkit_bin" "$webkit_dir"/bin/WPE*Process "$webkit_dir"/lib/lib*.so* "$firefox_bin" \
		"$libdir"/dri/*_dri.so "$libdir"/libEGL_mesa.so* "$libdir"/libgbm.so.1; do
		[ -f "$f" ] && echo "$f"
	done
	return 0
}
path_libs() { echo "$libdir:$root/usr/lib:$webkit_dir/lib"; return 0; }

faltando() { # sonames que o ldd não resolve com $root no caminho
	local f
	while IFS= read -r f; do
		LD_LIBRARY_PATH="$(path_libs)" ldd "$f" 2>/dev/null || true
	done < <(alvos) | awk '/not found/ {print $1}' | sort -u
	return 0
}

if [ "$so_verificar" = 1 ]; then
	passo "3/4: bibliotecas que faltam (só verificar)"
	f="$(faltando)"
	if [ -n "$f" ]; then
		echo "$f"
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

passo "3/4: bibliotecas do sistema que faltam (.deb de $NAV_MIRROR, $codename, $deb_arch; extraídos em $root)"
indice="$cache/Packages.$codename.$deb_arch"
if [ ! -s "$indice" ]; then
	: >"$indice.tmp"
	for pocket in "$codename" "$codename-updates" "$codename-security"; do
		for comp in main universe; do
			url="$NAV_MIRROR/dists/$pocket/$comp/binary-$deb_arch/Packages.gz"
			baixar "$url" "$cache/P-$pocket-$comp.gz" || falha "índice não baixou: $url (use NAV_MIRROR=… com outro espelho)"
			gzip -dc "$cache/P-$pocket-$comp.gz" >>"$indice.tmp"
		done
	done
	mv "$indice.tmp" "$indice"
fi
contents="$cache/Contents-$deb_arch.gz"
baixar "$NAV_MIRROR/dists/$codename/Contents-$deb_arch.gz" "$contents" || falha "Contents não baixou de $NAV_MIRROR (use NAV_MIRROR=… com outro espelho)"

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

# O que o ldd não vê, porque o navegador abre com dlopen: o EGL do Mesa e os drivers de software que o
# `EGL_PLATFORM=surfaceless` do WebKit sem tela usa (sem eles: "Could not create EGL display").
# Com root, o `--with-deps` já instalou o que o sistema precisa e esta lista não se aplica.
if [ "$(id -u)" != 0 ]; then
	for pkg in libegl-mesa0 libgl1-mesa-dri mesa-libgallium libgles2 libgbm1; do
		echo "  extra <- $pkg"
		instalar_pacote "$pkg"
	done
fi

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
cat >"$NAV_DIR/chromium.sh" <<SH
#!/usr/bin/env bash
export LD_LIBRARY_PATH="$(path_libs)\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "$chrome" "\$@"
SH
cat >"$NAV_DIR/webkit.sh" <<SH
#!/usr/bin/env bash
export LD_LIBRARY_PATH="$(path_libs)\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export EGL_PLATFORM=surfaceless
export WEBKIT_DISABLE_COMPOSITING_MODE=1
export WEBKIT_EXEC_PATH="$webkit_dir/bin"
export WEBKIT_INJECTED_BUNDLE_PATH="$webkit_dir/lib"
export __EGL_VENDOR_LIBRARY_FILENAMES="$root/usr/share/glvnd/egl_vendor.d/50_mesa.json"
export LIBGL_DRIVERS_PATH="$libdir/dri"
export GBM_BACKENDS_PATH="$libdir/gbm"
exec "$webkit_bin" "\$@"
SH
chmod 0755 "$NAV_DIR/chromium.sh" "$NAV_DIR/webkit.sh"
cat >"$NAV_DIR/env.sh" <<SH
# Gerado por scripts/browser-check/navegadores.sh. Uso: source este arquivo.
export PLAYWRIGHT_CORE="$core"
export NAV_CHROMIUM="$NAV_DIR/chromium.sh"
export NAV_WEBKIT="$NAV_DIR/webkit.sh"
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
      const b = await motor.launch({ executablePath: exe });
      console.log(nome + " " + b.version());
      await b.close();
    } catch (e) {
      console.log(nome + " NÃO ABRIU: " + String(e.message).split("\n")[0]);
      process.exitCode = 1;
    }
  }
})();
' "$core" "$NAV_DIR/chromium.sh" "$NAV_DIR/webkit.sh" "$firefox_bin"
echo
echo "Para usar:  source $NAV_DIR/env.sh && navegador webkit node scripts/browser-check/seta-presa-ao-no.mjs"

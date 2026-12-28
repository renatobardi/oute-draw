# Cabeçalhos de segurança

O app manda em toda resposta os cabeçalhos abaixo (`internal/server/headers.go`, issue #292). Nenhum deles
depende de cabeçalho do pedido: só do caminho, da query e da configuração.

| Cabeçalho | Valor | Onde |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Tudo |
| `Referrer-Policy` | `same-origin` | Tudo |
| `Permissions-Policy` | `microphone=(self), display-capture=(self), camera=(), geolocation=()` | Tudo |
| `Cross-Origin-Opener-Policy` | `same-origin` | Tudo |
| `Strict-Transport-Security` | `max-age=31536000` | Tudo, quando `DRAW_PUBLIC_URL` começa com `https://` |
| `Content-Security-Policy` | a política de conteúdo, abaixo | Páginas e arquivos do app; a API tem a dela |

Ao compartilhar a tela, o Chromium escreve no console `Permissions policy violation: camera is not allowed in this
document`. É um aviso: a tela é compartilhada (`display-capture=(self)`), e o app não usa a câmera.

## Listas do workspace (`ETag`)

As rotas de lista (desenhos, coleções, pessoas, convites, tokens, chamadas e auditoria) mandam `ETag` e
respondem 304 a um `If-None-Match` igual (issue #496). Continuam `Cache-Control: no-store`: nenhum cache,
do navegador ou no caminho, guarda a resposta; a própria página guarda o que tem na tela e manda o `ETag`
de volta. A marca é do conteúdo, junto com o workspace e a pessoa. Na lista de pessoas, o último acesso entra
na marca arredondado em 5 minutos (`internal/server/listtag.go`).

## Política de conteúdo

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:;
media-src 'self' blob: mediastream:; worker-src 'self' blob:; frame-src 'none';
object-src 'none'; base-uri 'self'; form-action 'self'; report-uri /api/public/csp-report;
frame-ancestors 'self'
```

Tudo vem da própria origem. As exceções foram medidas no navegador com a política mais dura
(`default-src 'self'`, sem exceção) em modo relatório, exercitando o app inteiro:

| Exceção | Quem usa | Medição |
|---|---|---|
| `script-src 'wasm-unsafe-eval'` | Recorte dos glifos das fontes na exportação e redução de imagem ao inserir | Observada. Sem ela, o botão "Exportar" do diálogo de exportação não habilita |
| `style-src 'unsafe-inline'` | Mermaid, o canvas, o documento e a exportação em PPTX escrevem `<style>` e atributo `style` | Observada |
| `img-src data: blob:` | Ícones do canvas, figura do documento, imagem colada e prévia de exportação | Observada |
| `font-src data:` | O SVG exportado leva as fontes dentro | Observada |
| `connect-src data:` | O editor transforma a imagem em bytes com `fetch(dataURL)` | Observada |
| `connect-src blob:`, `worker-src blob:` | Nada no que foi exercitado; ficam para a biblioteca de canvas, que cria workers e lê `blob:` em caminhos que dependem do navegador | Não observada |
| `media-src blob: mediastream:` | A chamada toca um `MediaStream` por `srcObject`. No Chromium e no Firefox, com a política mais dura, a chamada não relatou `media-src`; ficam porque a chamada não foi exercitada no WebKit | Não observada |

O que a política não aceita, de propósito:

- **`'unsafe-eval'`**: a cola do wasm das fontes montava funções a partir de texto. O build troca esses três
  trechos por funções comuns (`web/engine-assets.mjs`) e falha se a biblioteca mudar.
- **Script escrito na página**: o script do tema é um arquivo de `/assets/` (`web/src/theme-boot.js`).
- **Moldura de fora (`frame-src 'none'`)**: um elemento de incorporação gravado no desenho (vídeo, post, trecho
  de código de outro site) não carrega. A interface do Draw não tem ferramenta para criar esse elemento; ele só
  chega por arquivo importado ou por quem edita o conteúdo direto.
- **Host de fora**: `web/test/dist-hosts.test.mjs` falha se o `dist` citar um host que não esteja na lista aceita.

Onde cada política vai:

- **Páginas e arquivos do app** (`/`, `/login`, `/scene/…`, `/s/…`, `/assets/`, `/fonts/`): a política acima. Um
  worker herda a política da resposta do próprio arquivo, por isso `/assets/` leva a mesma.
- **API** (`/api/`, `/mcp`, `/healthz`): com `DRAW_CSP=enforce`, `default-src 'none'; frame-ancestors 'none'`. Em `report` e
  em `off`, só `frame-ancestors 'none'`, sem `Report-Only`.
- **`/privacidade` e `/termos`**, quando ligadas: uma política própria, imposta em qualquer valor de `DRAW_CSP`
  (`internal/legal/legal.go`): `default-src 'none'`, só o estilo da própria página (por hash), fonte e imagem da própria
  origem, e `frame-ancestors 'none'`.
- **Rotas que servem arquivo** (imagem do desenho, exportação da API de agentes, figura pública de incorporação,
  avatar): continuam com a política que o handler define, mais dura (`sandbox`).

## Quem pode emoldurar

`frame-ancestors` é imposto sempre, em qualquer valor de `DRAW_CSP`:

- `/s/<token>?embed=1`: qualquer site (`*`). Vale só com exatamente um `embed=1`, escrito assim. `embed=true`,
  `EMBED=1`, `embed=1&embed=0` e um caminho que não seja exatamente `/s/<token>` deixam a página fechada.
- Todo o resto do app, inclusive `/s/<token>` sem `embed=1`: só a própria origem (`'self'`).
- API, `/privacidade` e `/termos`: ninguém (`'none'`).

O nginx do host manda `X-Frame-Options: DENY` no vhost do Draw ([deploy](deploy.md#8-vhost-ansible)). Com ele, o
navegador recusa também a moldura de `?embed=1`: vale a regra mais dura das duas.

## Modo relatório primeiro

| `DRAW_CSP` | O que o app manda |
|---|---|
| `report` (padrão) | `Content-Security-Policy: frame-ancestors …` imposto, e a política inteira em `Content-Security-Policy-Report-Only` |
| `enforce` | A política inteira em `Content-Security-Policy` |
| `off` | Só `frame-ancestors …` |

No modo `report` o navegador não bloqueia nada: escreve no console o que bloquearia, e relata ao app.

## Relatórios de violação

O navegador manda cada violação, nos modos `report` e `enforce`, a `POST /api/public/csp-report`
(`internal/server/csp_report.go`). A rota não pede login, porque a violação de um convidado ou da página de entrada também
interessa. Por isso ela guarda o mínimo:

- **No log, só contagens**, a cada 5 min: diretiva, origem barrada (esquema e host, ou `inline`, `eval`, `self`, `extension`),
  a primeira parte do caminho da página (`/s`, `/scene`, `/w`…) e o modo. O endereço da página, que num link traz o token, e
  o endereço barrado inteiro não vão ao log. Nada vai ao banco, nem o endereço de quem mandou.
- **Limites:** corpo de 8 KiB; 30 por minuto por endereço (rajada de 60) e 600 por minuto somando todos; no máximo 51 linhas
  de log por rodada. O que passa recebe 429 ou 413.
- **O que não dá para saber:** qualquer um pode mandar um relatório falso. A contagem diz onde olhar, não prova nada.
- Extensões do navegador também geram relatórios (`blocked: extension`): não são defeito do app.

Para ver, no LXC, em `/opt/app`:

```sh
docker compose -f deploy/compose.yaml --env-file .env logs --since 168h draw | grep '"csp violation"'
```

Uma semana em `report` só com linhas de `extension`, ou nenhuma, é o sinal para definir `DRAW_CSP=enforce` no `.env` do LXC
e subir o app de novo. Reiniciar o app perde a contagem dos últimos 5 min.

## HSTS

O app fala HTTP atrás do proxy e não confia em `X-Forwarded-Proto`. Ele manda `Strict-Transport-Security` quando
o endereço público (`DRAW_PUBLIC_URL`) é `https://`. `DRAW_HSTS=off` desliga, para o caso de o nginx do host já
mandar o cabeçalho: dois valores para o mesmo cabeçalho confundem a conferência, e o navegador usa só o primeiro.

## Conferência no navegador

Os scripts de `scripts/browser-check/politica/` pedem um app local em `DRAW_AUTH_MODE=dev` com
`DRAW_CSP=enforce` (o `8-tema.cjs` pede dois apps em modo `proxy`) e exercitam editor, exportações, Mermaid, código, documento, chamada, link e moldura de outra
origem, contando as violações da política. O `README.md` de lá diz como rodar.

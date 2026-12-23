# Conferência da política de conteúdo no navegador (#292)

Os scripts exercitam o app local com a política **imposta** e contam, por passo, as violações da política
(evento `securitypolicyviolation` e console) e os erros de console. O que cada cabeçalho faz está em
[`docs/cabecalhos.md`](../../../docs/cabecalhos.md).

| Script | O que exercita |
|---|---|
| `1-desenhar.cjs` | Abrir o workspace, criar e abrir um desenho, desenhar (retângulo, texto, seta), inserir imagem pequena e imagem de 3200×2400 (reduzida no navegador). |
| `2-exportar.cjs` | Exportar PNG, SVG e PDF. Com `TAG=antes` contra um app da `main`, `cmp` dos dois SVG confere que o recorte das fontes não mudou. |
| `3-editor.cjs` | Comentário, histórico e prévia, Mermaid colado (oito tipos), código do diagrama, Biblioteca, slides em PDF e PPTX, apresentar, outros formatos, salvar em arquivo, copiar imagem, documento (digitar, tabela, figura, imprimir, Markdown), compartilhar, tema. |
| `4-chamada.cjs` | Chamada de voz entre duas janelas e compartilhar tela, com microfone e tela falsos. |
| `5-link-e-moldura.cjs` | Link de leitura, de edição e de apresentação como convidado; e link, workspace, editor, login e API numa moldura de outra origem (`localhost` em outra porta). |
| `6-arquivos-e-workspace.cjs` | Abrir arquivo no editor e Importar no workspace (seis formatos), colar imagem, ícone do time, miniaturas, Membros, Tokens, Configurações, Menções, Lixeira, Perfil (foto) e criar token. |
| `7-incorporacao-de-fora.cjs` | Um elemento de incorporação gravado no desenho (`LINK=…`): sob a política, nenhum pedido sai para outro site. O script responde ele mesmo os pedidos para fora. |
| `8-tema.cjs` | O tema sem piscar em `/login` e `/s/…`, nos dois temas, com o arquivo do tema atrasado 900 ms: a classe `dark` entra antes da primeira pintura. |
| `9-nova-aba-e-redirecionamento.cjs` | `Cross-Origin-Opener-Policy`: link em nova aba, volta ao app por redirecionamento de outra origem (o caminho do login) e o app aberto por outro site. O login Google de verdade não roda aqui. |
| `10-copiar-e-colar.cjs` | Copiar o desenho como imagem e colar imagem, no Chromium e no WebKit. |
| `capturas.cjs` | Capturas de antes e de depois das telas principais, nos dois temas e larguras, com a comparação pixel a pixel. |

Rode na ordem: cada script deixa na pasta de trabalho o que o seguinte usa.

```sh
node 1-desenhar.cjs && node 2-exportar.cjs && node 3-editor.cjs && node 4-chamada.cjs \
  && node 5-link-e-moldura.cjs && node 6-arquivos-e-workspace.cjs && node 7-incorporacao-de-fora.cjs
```

## Ambiente (fora do repositório)

- `playwright` com o Chromium, o WebKit e o Firefox dele (`npx playwright install chromium webkit firefox`).
  `PLAYWRIGHT` aponta para o `node_modules/playwright` quando ele não está no caminho do Node.
- O app local: `npm ci && npm run build` em `web/`, `go build ./cmd/oute-draw`, um Postgres local e
  `DRAW_AUTH_MODE=dev DRAW_CSP=enforce OPENROUTER_API_KEY=<qualquer texto> DRAW_DATABASE_URL=… DRAW_LISTEN=127.0.0.1:8192`.
  A chave só liga o diálogo de IA: o Mermaid colado é desenhado no navegador e a IA não é chamada.
  Dados de teste só: o repositório é público.
- `8-tema.cjs` pede dois apps em `DRAW_AUTH_MODE=proxy` (as páginas sem login): `DRAW_ANTES`, construído da
  `main`, e `DRAW_DEPOIS`.
- Variáveis: `DRAW_URL` (padrão: a porta 8192 da máquina local), `BROWSER` (`chromium`, `webkit` ou `firefox`),
  `DRAW_WORK` (pasta das capturas, dos downloads e dos ids; padrão: `draw-politica` na pasta temporária).

## O que os scripts trocam no navegador

- O seletor de arquivo nativo (`showOpenFilePicker`, `showSaveFilePicker`) é retirado, para o app cair no
  `<input type="file">` e no download comum, que o Playwright alcança.
- `window.print` é trocado por uma função que anota a folha de impressão (texto e figuras) e avisa o fim.
- No Chromium, `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` dão microfone e tela falsos.
  No Firefox só o microfone é falso, e a tela não é compartilhada. No WebKit a
  chamada se exercita com `../chamada-tres-navegadores.mjs`, que troca o microfone e a tela por um tom e um canvas.
- A recusa de moldura aparece no console como erro da política: no `5-link-e-moldura.cjs` ela é o resultado
  esperado e sai na coluna "recusas no console", não como violação.

## Medir o que o pacote usa

`SEM="'wasm-unsafe-eval'"` tira uma exceção da política da resposta, para ver o que quebra sem ela.

`STRICT=1` troca a política da resposta pela mais dura (`default-src 'self'`, sem exceção) em modo relatório.
Nada é bloqueado, e cada linha `viol:` diz uma exceção que o pacote usa de fato: é de onde vem a tabela de
`docs/cabecalhos.md`.

Nos dois modos a resposta da página é reescrita pelo teste, e o Chromium passa a recusar o WebSocket do app
(`ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`). Para medir também a colaboração e a chamada, acrescente
`PW_ARGS="--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets"`.

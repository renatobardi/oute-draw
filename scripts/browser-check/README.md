# Conferências no navegador

Três grupos de scripts. `run.sh` (e as páginas `*.html`) conferem o que o servidor desenha. Os `*.mjs` abaixo
(issue #174) dirigem o app local, no Firefox quando a linha não diz outro, com o Playwright e guardam capturas em `docs/design/capturas/pr-<n>/`. Os de `politica/` (#292) contam as violações da política de conteúdo.

| Script | O que confere |
|---|---|
| `icones-erro.mjs` | Os três ramos de erro do download da figura de um ícone do time (inserir, painel Código, trocar o estilo). |
| `biblioteca-pedidos.mjs` | Biblioteca antes e depois do #166, nos dois temas e larguras, pixel a pixel; pedidos de figura da grade visível e da margem do `loading="lazy"`. |
| `biblioteca-capturas.mjs` | As capturas da Biblioteca do #168 (busca, dica, nós, caber na tela, exportar). |
| `caber-na-tela.mjs` | "Caber na tela" a 390 e 1280 px (#194): três nós de cor viva, conferidos por pixel inteiros, fora da barra, do dock de zoom e da folha do painel. `DRAW_FASE=antes` ou `depois` dá o sufixo das capturas. |
| `caber-na-tela-ramos.mjs` | O `Shift 1` nos ramos do #194 que só tinham sido lidos no código (folha fechada, chamada de voz, 391 a 761 px, painel Propriedades com seleção) e as ações do dock de zoom e da Biblioteca (#202). Não use Ctrl + roda: o Firefox toma como zoom da página e o grava para o site. Rode sem outra carga na máquina. |
| `rotulos-vizinhos.mjs` | AWS Lambda, Azure Function Apps e Google Cloud BigQuery inseridos pela Biblioteca (a 120 px) e "Caber na tela", a 390 e 1280 px nos dois temas (#204): as caixas dos rótulos vizinhos não se cruzam e o vão entre elas não tem tinta, por pixel. `DRAW_FASE=antes` contra um app da `main`. |
| `revisar-fora-da-barra.mjs` | O botão Revisar no menu principal e a barra de ferramentas que cabe sem rolar a 1280 x 800 (#202), com a IA simulada. `DRAW_FASE=antes` contra um app da `main`. |
| `barra-sobre-o-dock.mjs` | O fundo da barra de ferramentas acima do topo do dock de zoom a 500x800, 390x844 e 1280x800 (#202). |
| `anexo-ia.mjs` | Foto, print e PDF no diálogo de IA (#149), a 1280 e a 390 px: dica do cartão "Descrever para a IA", botão de anexo, avisos de tipo e tamanho antes do envio, recusa do servidor, servidor sem modelo de visão e o envio em multipart. A IA é simulada pelo script. `DRAW_FASE=antes` contra um app da `main`. |
| `forma-do-no.mjs` | A forma do nó (#383): losango e elipse feitos pelo código, nos três conectores, a 1280 e a 390 px; confere no desenho salvo que cada ponta de seta toca o contorno e falha acima de `DRAW_LIMITE_PX` (padrão 2 px; #417). `DRAW_FASE=antes` contra um app da `main` tira o `[forma: …]` do código. |
| `forma-do-no-mover.mjs` | Os três casos de mover do `AGENTS.md` com losango e elipse (#383): arrasta o losango (seta presa e texto preso), redimensiona a elipse e arrasta tudo selecionado (grupo); mede no desenho salvo onde as setas terminam e falha se a ponta passa de `DRAW_LIMITE_PX` (padrão 2 px), se um nome sai do centro da forma, se o grupo não anda junto ou se o rótulo posto na seta sai do meio do traço dela (#417). `DRAW_FASE=antes` contra um app da `main`, com caixas. |
| `sorteio-300.mjs` | O desenho do sorteio de 300 nós e 600 ligações com nome, no app. |
| `medicoes.mjs` | Pixels da legenda ao trocar de tema (#142), `title` (#145 e #143), tamanho do PNG e do SVG exportados (#145). Log em `medicoes.log`. |
| `senha-de-link.mjs` | Senha de link (#289), a 1280 e a 390 px, no Chromium (`PLAYWRIGHT` aponta para o pacote `playwright`): senha curta recusada em "Compartilhar" e, na tela "Desenho protegido", "Senha incorreta" e depois "Muitas tentativas". `DRAW_FASE=antes` contra um app da `main`. |
| `convidado-e-chamada.mjs` | Chamada só entre membros e convidado marcado (#288), a 1280 e a 390 px, no Chromium com microfone e tela falsos: dois membros e dois convidados (link de leitura e de edição) no mesmo desenho; os convidados mandam anúncio e oferta de mídia pela própria conexão ao vivo, e o script conta as conexões de mídia de cada página. Também a presença, o comentário, o histórico e a barra da chamada entre 768 e 1100 px. `DRAW_FASE=antes` contra um app da `main`. |
| `chamada-tres-navegadores.mjs` | A chamada entre dois membros de contas diferentes e um convidado de leitura, em três navegadores (#288), sob a política imposta (#292): bytes de áudio e de tela pelo `getStats`. Chromium, WebKit e Firefox (`BROWSER`). |
| `elementos-fora-da-lista.mjs` | Desenho com elementos fora da lista e links recusados (#287), por cada caminho até o canvas, em edição, somente leitura e na página do link: nenhum quadro embutido, nenhum link recusado abre. Os três navegadores. |
| `ia-no-editor.mjs` | O diálogo de IA dentro do editor (#281, #295), a 1280 e 390 px, claro e escuro, com um provedor falso: gerar, editar, recusas, como fecha e teclado. Chromium e WebKit. |
| `tamanho-do-envio.mjs` | O tamanho do que o editor manda (#289), contra os tetos de `docs/limites.md`. Os três navegadores. |
| `sair-sem-perder.mjs` | Recarregar, sair e fechar logo depois de uma mudança grande: nada se perde. Os três navegadores. |
| `montar-fluxo.mjs` | Montar o fluxo à mão (#384): cinco passos só pelo teclado, o `+` de cada lado, o próximo nó com o texto em edição, a forma solta sobre a seta que a divide (destaque, estilo e pontas, rótulo, desfazer e refazer), seta presa, texto preso e grupo, quem só lê, a janela Atalhos aberta e o `+` a 390, 768 a 1100 e 1280 px com o painel lateral aberto e fechado. O piso é de 2 `+` à vista (#417); só o painel que cobre o canvas inteiro (768 px) e a forma sob o painel aberto depois do ajuste (até 900 px) o dispensam, e esta última é medida de novo depois de "Caber na tela", com o piso de volta. `BROWSER=firefox\|chromium\|webkit`. |
| `custo-observador.mjs` | O custo do observador de painéis da camada do fluxo (#417): chamadas do `MutationObserver`, contas de painel e quadros numa sessão (arrasto, rolagem, teclas, painel que abre e fecha) e o caso de um `aside` que só muda de estilo para cima do `+`, que tem de se esconder. Rode contra um app da `main` (o último caso falha) e contra o do PR. |
| `seta-presa-ao-no.mjs` | Ctrl+A e arrastar (#402) num desenho do código com caixa, losango e elipse, a 1280 e 390 px: mede no desenho salvo a que elemento cada ponta de seta está presa e a que distância do contorno ela termina, antes e depois do gesto, depois de desfazer e de refazer, e (1280 px) depois de mover só a elipse. Precisa do Node 22.6+ (lê o compilador de `web/src`). `DRAW_FASE=antes` contra um app da `main`. |
| `traco-livre-lado-a-lado.mjs` | O traço livre do editor ao lado do SVG e do PNG do servidor (#433), a 1280 e 390 px: desenha uma onda com o mouse, mede a tinta por coluna nos três e confere a diferença de até 25%; com a janela "Exportar imagem" aberta e o traço selecionado, Delete, Backspace, Tab e setas não mexem no desenho e Esc fecha. `DRAW_PASSO` (px entre pontos), `BROWSER`, `DRAW_FASE=antes` contra um app do commit anterior ao #468. |
| `codigo-na-fila.mjs` | O código do modelo fica na fila até o painel tratá-lo (#414, critério 4), nos três navegadores: o fechamento real nos primeiros 100 ms (um observador clica em "Voltar aos desenhos" no instante em que o painel aparece e o script confere que o timer de 100 ms foi limpo antes de disparar), o teclado com a janela aberta (Delete, Backspace, setas, Tab e Esc em "Novo desenho" e em cada controle do painel de código, com o desenho todo selecionado), as larguras de 768 a 1100 px com o painel aberto e fechado, e os botões da janela "Novo desenho" e do painel de código. `PLAYWRIGHT_EXECUTABLE` aponta para o navegador quando o do Playwright não abre. `DRAW_FASE=antes` contra um app da `main`; `DRAW_SO=1,2` escolhe as seções. |
| `semear-icones.sh` | Cria os 200 ícones `time-000`..`time-199` num app local em modo dev. |
| `politica/` | A política de conteúdo imposta (#292), no Chromium, no WebKit e no Firefox: o app inteiro, a chamada, a moldura de outra origem e o tema sem piscar. Tem `README.md` próprio. |

## Ambiente (fora do repositório)

- `playwright-core` 1.66.1 numa pasta de trabalho (`npm i playwright-core@1.66.1`) e o Firefox dele (`npx playwright-core install firefox`).
  Aponte `PLAYWRIGHT_CORE` para `.../node_modules/playwright-core`. O Firefox de `/opt/oute/firefox` é o de série e não fala o protocolo do Playwright.
- O app local: `npm ci && npm run build` em `web/`, `go build ./cmd/oute-draw`, um Postgres local e
  `DRAW_AUTH_MODE=dev DRAW_DATABASE_URL=… DRAW_LISTEN=127.0.0.1:8099`. Dados de teste só: o repositório é público.
- `biblioteca-pedidos.mjs` pede um segundo app, em outra porta (`DRAW_ANTES`), construído do commit anterior ao #166 (`04ac464`), no mesmo banco.
- `medicoes.mjs` seção 4 pede um terceiro app em `DRAW_AUTH_MODE=proxy` (`DRAW_PROXY`, com `DRAW_SECRET` de teste de 32 caracteres).
- Variáveis: `DRAW_URL`, `DRAW_PR` (número do PR: pasta das capturas), `DRAW_SHOTS` (padrão `docs/design/capturas`).

A 390 px a janela é de 390×844 de verdade (o Playwright não tem o piso de 450 px do Firefox com Marionette).

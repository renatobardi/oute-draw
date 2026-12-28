# Conferências no navegador

Três grupos de scripts. `run.sh` (e as páginas `*.html`) conferem o que o servidor desenha. Os `*.mjs` abaixo
(issue #174) dirigem o app local, no Firefox quando a linha não diz outro, com o Playwright e guardam capturas em `docs/design/capturas/pr-<n>/`. Os de `politica/` (#292) contam as violações da política de conteúdo.

| Script | O que confere |
|---|---|
| `listas-sozinhas.mjs` | As listas do workspace que se atualizam sozinhas (#496), com duas pessoas (app em `DRAW_AUTH_MODE=proxy`, `DRAW_ADMIN_EMAILS=ana@exemplo.test`, banco vazio): o que uma cria aparece na outra em até 30 s, o ciclo sem mudança recebe 304 sem refazer a tela, e nada sai com janela, menu, aba oculta ou busca em digitação; depois de trocar um papel o `<select>` em foco não segura o ciclo, e "Carregar mais" na Auditoria com a atualização no ar não perde linha (argumento `carregar-mais`, `DRAW_LATENCIA` e `DRAW_VEZES`). O argumento `pedidos` conta os pedidos de uma aba parada em 121 s e `capturas` guarda as telas (`DRAW_FASE`, `DRAW_PR`). `BROWSER=firefox\|chromium\|webkit`. |
| `icones-erro.mjs` | Os três ramos de erro do download da figura de um ícone do time (inserir, painel Código, trocar o estilo). |
| `chave-no-webkit.mjs` | O ícone `chave` (#395), a 1280 px: o ponto gravado na figura tem a cor do papel e o navegador o pinta nela, com capturas do nó; e, a 1280 e 390 px, o painel "Código do diagrama" diante do clique fora (papel, cabeçalho, barra de ferramentas). `BROWSER=webkit\|chromium\|firefox`. |
| `biblioteca-pedidos.mjs` | Biblioteca antes e depois do #166, nos dois temas e larguras, pixel a pixel; pedidos de figura da grade visível e da margem do `loading="lazy"`. |
| `biblioteca-capturas.mjs` | As capturas da Biblioteca do #168 (busca, dica, nós, caber na tela, exportar). |
| `caber-na-tela.mjs` | "Caber na tela" a 390 e 1280 px (#194): três nós de cor viva, conferidos por pixel inteiros, fora da barra, do dock de zoom e da folha do painel. `DRAW_FASE=antes` ou `depois` dá o sufixo das capturas. |
| `caber-na-tela-ramos.mjs` | O `Shift 1` nos ramos do #194 que só tinham sido lidos no código (folha fechada, chamada de voz, 391 a 761 px, painel Propriedades com seleção) e as ações do dock de zoom e da Biblioteca (#202). Não use Ctrl + roda: o Firefox toma como zoom da página e o grava para o site. Rode sem outra carga na máquina. **Só Firefox:** com `BROWSER=chromium` ou `webkit` o zoom da página é outro e o roteiro falha (#501, rodado nos dois). |
| `rotulos-vizinhos.mjs` | AWS Lambda, Azure Function Apps e Google Cloud BigQuery inseridos pela Biblioteca (a 120 px) e "Caber na tela", a 390 e 1280 px nos dois temas (#204): as caixas dos rótulos vizinhos não se cruzam e o vão entre elas não tem tinta, por pixel. `DRAW_FASE=antes` contra um app da `main`. |
| `revisar-fora-da-barra.mjs` | O botão Revisar no menu principal e a barra de ferramentas que cabe sem rolar a 1280 x 800 (#202), com a IA simulada. `DRAW_FASE=antes` contra um app da `main`. |
| `barra-sobre-o-dock.mjs` | O fundo da barra de ferramentas acima do topo do dock de zoom a 500x800, 390x844 e 1280x800 (#202). |
| `anexo-ia.mjs` | Foto, print e PDF no diálogo de IA (#149), a 1280 e a 390 px: dica do cartão "Descrever para a IA", botão de anexo, avisos de tipo e tamanho antes do envio, recusa do servidor, servidor sem modelo de visão e o envio em multipart. A IA é simulada pelo script. `DRAW_FASE=antes` contra um app da `main`. |
| `forma-do-no.mjs` | A forma do nó (#383): losango e elipse feitos pelo código, nos três conectores, a 1280 e a 390 px; confere no desenho salvo que cada ponta de seta toca o contorno e falha acima de `DRAW_LIMITE_PX` (padrão 2 px; #417). `DRAW_FASE=antes` contra um app da `main` tira o `[forma: …]` do código. |
| `forma-do-no-mover.mjs` | Os três casos de mover do `AGENTS.md` com losango e elipse (#383): arrasta o losango (seta presa e texto preso), redimensiona a elipse e arrasta tudo selecionado (grupo); mede no desenho salvo onde as setas terminam e falha se a ponta passa de `DRAW_LIMITE_PX` (padrão 2 px), se um nome sai do centro da forma, se o grupo não anda junto se o rótulo posto na seta sai do meio do traço dela (#417) ou se o rótulo "sim" do código (pílula e texto) sai de 24 ± 8 px do traço, ao mover, redimensionar, mover tudo, desfazer e refazer (#483). `DRAW_FASE=antes` contra um app da `main`, com caixas. |
| `fluxo-animado.mjs` | O fluxo animado (#385), a 1280 e 390 px e nos dois temas (argumentos: largura e tema): pelo que a camada pinta, a ordem num ramo, num ciclo, numa sequência e numa raia, o pulso, que ligar não grava nem manda mensagem ao vivo, movimento reduzido, aba oculta, apresentação, "Exportar imagem" e "Compartilhar". `DRAW_FASE=antes` contra um app da `main` só guarda as capturas; `DRAW_SEM_CAPTURA=1` só confere. |
| `fluxo-animado-larguras.mjs` | A barra da apresentação de 390 a 1280 px, e o fluxo de quem abre por link ("Pode ver" e "Pode editar"). |
| `fluxo-animado-imagem.mjs` | O SVG animado num `<img>`, da rota sem login e (`DRAW_SVG`) o exportado: anda nos três navegadores, e fica parado com menos movimento. |
| `fluxo-animado-formatos.mjs` | PNG, SVG, PDF, PPTX e a imagem incorporada iguais aos de um app da `main` (`DRAW_ANTES`, no mesmo banco), com o fluxo ligado. |
| `fluxo-animado-pesado.mjs` | O SVG animado de pior caso num `<img>`: por tipo de desenho caro de pintar, quase o maior que ainda sai animado. |
| `fluxo-animado-custo.mjs` | O custo com 300 nós e 600 conexões (`NOS`, `SETAS`; `ESTRELA=1` faz todas correrem juntas): quadros por segundo e o maior vão, desligado e ligado, parado e arrastando, e o `<img>`. |
| `raia.mjs` | A raia (#439), a 1280 e 390 px (o argumento é a largura): três áreas e oito passos, deitada e em pé; no desenho salvo, seta presa, texto preso e grupo, desfazer e refazer, mover sem mudar o código, a Vista desligada nos dois painéis, o erro de passo fora de faixa e o teclado com o painel de código aberto. `DRAW_FASE=antes` contra um app da `main` só guarda as capturas; `DRAW_COMUM=1` desenha o mesmo código sem a linha `raia`; `BROWSER=firefox\|chromium\|webkit`. |
| `forma-texto-preso.mjs` | O que a prova das formas deixava de fora (#383): texto preso por contêiner a losango e elipse, criado por Enter e por duplo clique, que segue a forma ao mover, redimensionar e desfazer; Delete, Backspace, Tab, Shift+Tab e setas com "Exportar imagem" e "Atalhos" abertas (1280 e 390 px) sem mudar o desenho, e Esc fecha; capturas no tema escuro a 1280 e 390 px e a 768, 900 e 1100 px com o painel de código aberto e fechado. `BROWSER=firefox\|chromium\|webkit`; `DRAW_SO=texto,janela,capturas`. |
| `sorteio-300.mjs` | O desenho do sorteio de 300 nós e 600 ligações com nome, no app. |
| `medicoes.mjs` | Pixels da legenda ao trocar de tema (#142), `title` (#145 e #143), tamanho do PNG e do SVG exportados (#145). Log em `medicoes.log`. |
| `senha-de-link.mjs` | Senha de link (#289), a 1280 e a 390 px, no Chromium (`PLAYWRIGHT` aponta para o pacote `playwright`): senha curta recusada em "Compartilhar" e, na tela "Desenho protegido", "Senha incorreta" e depois "Muitas tentativas". `DRAW_FASE=antes` contra um app da `main`. |
| `convidado-e-chamada.mjs` | Chamada só entre membros e convidado marcado (#288), a 1280 e a 390 px, no Chromium com microfone e tela falsos: dois membros e dois convidados (link de leitura e de edição) no mesmo desenho; os convidados mandam anúncio e oferta de mídia pela própria conexão ao vivo, e o script conta as conexões de mídia de cada página. Também a presença, o comentário, o histórico e a barra da chamada entre 768 e 1100 px. `DRAW_FASE=antes` contra um app da `main`. |
| `chamada-tres-navegadores.mjs` | A chamada entre dois membros de contas diferentes e um convidado de leitura, em três navegadores (#288), sob a política imposta (#292): bytes de áudio e de tela pelo `getStats`. Chromium, WebKit e Firefox (`BROWSER`). |
| `elementos-fora-da-lista.mjs` | Desenho com elementos fora da lista e links recusados (#287), por cada caminho até o canvas, em edição, somente leitura e na página do link: nenhum quadro embutido, nenhum link recusado abre. Os três navegadores. |
| `ia-no-editor.mjs` | O diálogo de IA dentro do editor (#281, #295), a 1280 e 390 px, claro e escuro, com um provedor falso: gerar, editar, recusas, como fecha e teclado. Chromium e WebKit. |
| `tamanho-do-envio.mjs` | O tamanho do que o editor manda (#289), contra os tetos de `docs/limites.md`. Os três navegadores. |
| `sair-sem-perder.mjs` | Recarregar, sair e fechar logo depois de uma mudança grande: nada se perde. Os três navegadores. |
| `aceite-teclado.mjs` | O aceite dos termos por cima do editor aberto (#488), Chromium e WebKit: com a janela aberta, Tab, Shift+Tab, Esc, Delete, Backspace, setas e Ctrl+X; o foco fica na janela (passa pelo `summary`), ela segue aberta e a faixa do editor ao lado dela não muda (hash da captura). Pede `DRAW_REINICIAR`, o comando que reinicia o app com a versão seguinte de `DRAW_LEGAL_VERSION`. |
| `montar-fluxo.mjs` | Montar o fluxo à mão (#384): cinco passos só pelo teclado, o `+` de cada lado, o próximo nó com o texto em edição, a forma solta sobre a seta que a divide (destaque, estilo e pontas, rótulo, desfazer e refazer), seta presa, texto preso e grupo, quem só lê, a janela Atalhos aberta e o `+` a 390, 768 a 1100 e 1280 px com o painel lateral aberto e fechado. Em tela de toque (`hasTouch`): 44 px com `(pointer: coarse)` e o toque cria o próximo nó; no tema escuro, o `+` e a forma solta sobre a seta; o nó redimensionado. O arrasto espera dois quadros entre os pontos: sem isso o WebKit sem tela junta os movimentos e a jornada da seta falha. O piso é de 2 `+` à vista (#417); só o painel que cobre o canvas inteiro (768 px) e a forma sob o painel aberto depois do ajuste (até 900 px) o dispensam, e esta última é medida de novo depois de "Caber na tela", com o piso de volta. `BROWSER=firefox\|chromium\|webkit`. |
| `custo-observador.mjs` | O custo do observador de painéis da camada do fluxo (#417), nos três navegadores: o tempo dentro da função do `MutationObserver` do corpo, os quadros que ele pede, as contas de painel e os quadros numa sessão (arrasto, rolagem, teclas, painel que abre e fecha), repetida `DRAW_RODADAS` vezes (padrão 5, com mediana e pior); o ponto do laser, o cursor de quem colabora e um elemento fora do canvas com o estilo mudando a cada quadro; e o `aside` que só muda de estilo para cima do `+`, que tem de se esconder. `DRAW_OBSERVADOR=childlist` põe o observador de antes do #482 (só `childList`) no mesmo app, para comparar; esse caso do `aside` falha nele, e é o esperado. O que o observador pede ou não pede a cada tipo de mudança é conferido sem navegador em `web/src/engine/panelWatch.test.ts`, que roda no CI. Sem as bibliotecas do sistema para o Chromium e o WebKit, `LD_LIBRARY_PATH` e `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` apontam para as que houver. |
| `seta-presa-ao-no.mjs` | Ctrl+A e arrastar (#402) num desenho do código com caixa, losango e elipse, a 1280 e 390 px: mede no desenho salvo a que elemento cada ponta de seta está presa e a que distância do contorno ela termina, antes e depois do gesto, depois de desfazer e de refazer, e (1280 px) depois de mover só a elipse. Precisa do Node 22.6+ (lê o compilador de `web/src`). `DRAW_FASE=antes` contra um app da `main`. |
| `traco-livre-lado-a-lado.mjs` | O traço livre do editor ao lado do SVG e do PNG do servidor (#433), a 1280 e 390 px: desenha uma onda com o mouse, mede a tinta por coluna nos três e confere a diferença de até 25%; com a janela "Exportar imagem" aberta e o traço selecionado, Delete, Backspace, Tab e setas não mexem no desenho e Esc fecha. Com o fundo "Escuro", a 1280 e 390 px, a prévia e o PNG baixado pintam o traço claro sobre fundo escuro, e o teclado é repetido. `DRAW_PASSO` (px entre pontos), `BROWSER`, `DRAW_FASE=antes` contra um app do commit anterior ao #468. |
| `galeria-modelos.mjs` | A galeria de modelos (#418), nos três navegadores: busca sem acento e caixa, etapas, a 390 px a lista rola com a busca à vista, teclado (↓, setas, Enter, Esc, Delete) sem mudar nada atrás da janela, modelo primeiro e estilo depois (o estilo vai no código do desenho novo), como a janela fecha, larguras de 768 a 1100 px, o cartão do canvas vazio ("Ver todos") e as capturas. |
| `novo-desenho-modelos.mjs` | O catálogo gerado (#414), nos três navegadores: capturas de "Novo desenho" (claro e escuro) e do cartão "Comece seu desenho" a 1280 e 390 px, ao menos as miniaturas dos modelos da lista do roteiro (o catálogo cresce com as outras issues) e nenhuma vazia, cada modelo criando o desenho pelas duas telas e o recarregamento antes de o painel desenhar (o timer de 100 ms parado até recarregar; a fila vem do `sessionStorage`). `DRAW_FASE=antes` contra um app da `main`: só o recarregamento falha, o esperado. |
| `modelos-entrega-ia.mjs` | Os nove modelos da entrega à operação e de IA (#420): cada um criado por "Novo desenho" a 1280 e 390 px (nós e setas no desenho salvo, nenhum erro na página) e o código de cada um colado com `cor: pastel`, `forte` e `contorno`, com as capturas em `docs/design/capturas/pr-<n>/`. O cruzamento de seta com nó e nome é conferido por cálculo em `web/src/models/setas.test.ts`. `BROWSER=firefox\|chromium\|webkit`; `DRAW_SO=1,2` escolhe as seções. |
| `descoberta-ao-desenho.mjs` | Os oito modelos da descoberta ao desenho (#419): a janela "Novo desenho" os lista com os seis de antes e cada um cria o desenho com o título do modelo; cada um nos ajustes de cor `pastel`, `forte` e `contorno` (painel "Estilo do diagrama"), com captura do desenho todo e, no desenho salvo, nenhuma seta por dentro de um nó, de um nome de seta ou de um nome de grupo que não é o dela; a janela a 390 px (cabe e rola) e Esc, Delete, Backspace, Tab e setas com ela aberta. `DRAW_SO=1,2,3` escolhe as seções; `BROWSER`. |
| `modelos-fluxo.mjs` | Os seis modelos de fluxo (#426) em "Novo desenho": capturas a 1280 e 390 px, cada modelo criando o desenho com losango, elipse e setas presas nas duas pontas, o diálogo de 768 a 1100 px (e o editor com o painel de código aberto e fechado), como o diálogo fecha e o teclado com ele aberto. `DRAW_FASE=antes` contra um app da `main`; `BROWSER=firefox\|chromium\|webkit`. |
| `comparar-capturas.mjs` | Compara pixel a pixel as capturas `antes` e `depois` de uma pasta (o nome leva `ANTES` no lugar da fase). |
| `codigo-na-fila.mjs` | O código do modelo fica na fila até o painel tratá-lo (#414, critério 4), nos três navegadores: o fechamento real nos primeiros 100 ms (um observador clica em "Voltar aos desenhos" no instante em que o painel aparece e o script confere que o timer de 100 ms foi limpo antes de disparar), o teclado com a janela aberta (Delete, Backspace, setas, Tab e Esc em "Novo desenho" e em cada controle do painel de código, com o desenho todo selecionado), as larguras de 768 a 1100 px com o painel aberto e fechado, e os botões da janela "Novo desenho" e do painel de código. `PLAYWRIGHT_EXECUTABLE` aponta para o navegador quando o do Playwright não abre. `DRAW_FASE=antes` contra um app da `main`; `DRAW_SO=1,2` escolhe as seções. |
| `estilo-alto-contraste.mjs` | O estilo pronto "Alto contraste" (#425), a 1280 e 390 px nos dois temas e de 768 a 1100 px: ligá-lo no painel "Estilo do diagrama", os seis papéis com traço e trama próprios no desenho salvo (e nenhum nó ou grupo movido), a escolha de Cor desligada enquanto ele vale, o teclado com o foco no painel (Delete, Backspace, Esc, Tab e setas), reabrir o desenho marcado, outro estilo pronto tirando a paleta e um Ctrl+Z desfazendo tudo. Guarda também as capturas passadas pelas matrizes de protanopia, deuteranopia e tritanopia (Machado, 2009, em RGB linear) e em cinza. `BROWSER=firefox\|chromium\|webkit`; o argumento `antes` roda contra um app da `main`. |
| `papeis-pessoa-ia.mjs` | Os papéis `pessoa` e `ia` (#428), a 1280 e 390 px nos dois temas e de 768 a 1100 px: o código com os papéis novos, a seção Papel do painel Propriedades (oito papéis; escolher Pessoa e IA muda o papel e a cor no desenho salvo), os oito pontos de cada estilo do time, Configurações > Estilos do time com uma paleta salva com seis papéis (abre com os dois novos na cor padrão e salva sem erro), o teclado (Delete, Backspace, Tab, setas, Esc) com o painel aberto e como o painel fecha. `DRAW_TEMA` e `DRAW_LARGURA` escolhem um tema e uma largura, e `DRAW_SO=editor,config,larguras` as seções; o argumento `antes` roda contra um app da `main` (código com `destaque` e `mensageria` no lugar dos papéis novos). `BROWSER=firefox\|chromium\|webkit`. |
| `pecas-isometricas.mjs` | As peças isométricas do kit de arquitetura (#451), pelo Biblioteca, a 1280 e 390 px: o grupo "Peças isométricas: Arquitetura" com as 8 peças, um elemento por clique no desenho salvo (imagem com `customData { icon, role }`) e os arquivos SVG guardados no servidor; nítida a 400% (meios-tons do editor contra o mesmo SVG pintado direto, teto 1,6× + 200); seta presa à peça movida, tudo selecionado movido junto e duplo clique que não cria texto; Delete, Backspace, Tab, setas e Esc com a Biblioteca em foco. Chromium ou WebKit (usa Ctrl + roda). `DRAW_SO=zoom-mover` roda só o zoom e o mover. |
| `biblioteca-pecas-janela.mjs` | A Biblioteca antes e depois do grupo de peças (#451), a 1280, 1100, 1024, 768 e 390 px: se o grupo está lá, se o botão de uma peça fica à vista e livre entre 768 e 1100 px e como a janela fecha (botão, Esc, clique fora). `DRAW_FASE=antes` contra um app da `main`. |
| `vista-isometrica.mjs` | A chave de vista (#447), a 1280 e 390 px, no Chromium e no WebKit (`BROWSER`): troca plana ↔ isométrica pelo painel "Estilo do diagrama" (um passo do histórico: Ctrl+Z e Ctrl+Shift+Z), "Vista: Plana" devolve as mesmas peças e tamanhos, e os três casos de mover com blocos (arrastar um bloco: peças, nome e setas presas ao topo; Ctrl+A e arrastar; desfazer, refazer e duplicar), com a ordem de pintura dos blocos conferida em cada passo, o rótulo da seta junto do traço e Delete, Backspace, Tab, setas e Esc com o foco no painel sem mexer no desenho. Mede no desenho salvo e falha acima de `DRAW_LIMITE_PX` (padrão 2,5 px). |
| `vista-acoes.mjs` | As ações da tela que o #447 muda: o campo Vista do painel de código (trocar, código e desenho mudam, desligado na sequência), "Aplicar" de um código com `estilo vista`, a recusa na sequência, o aviso de mais de 15 blocos, como o painel de código fecha e a linha Vista do painel "Estilo do diagrama" de 768 a 1100 px (à vista e recebendo o clique). 1280, 390, 768, 900 e 1100 px (`DRAW_LARGURA` para uma). |
| `vista-modelos.mjs` | Os 17 modelos das issues #419 e #420 (`web/test/fixtures/modelos-419-420.json`) nas duas vistas, pelo servidor: cria o desenho por código pela API e guarda o PNG que o servidor exporta. Espera a vez quando o servidor limita os pedidos (429). |
| `vista-tempo.mjs` | O tempo de desenhar o maior diagrama que o servidor aceita (300 nós, 600 ligações, 8 níveis de grupo), em plana e em isométrica; `DRAW_REPO` aponta para o checkout da `main` para a medição "contra a base". Dá o tempo de relógio e o de CPU. |
| `sequencia.mjs` | O diagrama de sequência no editor (#382), a 1280 e 390 px: aplica o código pelo painel "Código do diagrama", renomeia um participante por duplo clique, arrasta um participante e confere o código lido de volta; "Aplicar" refaz o layout. Guarda o editor no tema escuro e, com `DRAW_DRAWIO=<arquivo>`, o `.drawio` exportado pelo menu. `BROWSER=firefox\|chromium\|webkit`. |
| `estilos-janelas.mjs` | Os vários estilos do workspace (#462), critério 4, a 1280 e 390 px nos dois temas, em Chromium e WebKit (`BROWSER`): cada janela e painel do editor (Compartilhar, Histórico, Comentários, Código, Apresentar, Slides, Biblioteca, Exportar imagem, Outros formatos, Gerar diagrama, Chamada, Atalhos, Limpar) aberto, cada controle de dentro exercitado (clicar, preencher, escolher) com o que mudou, como a janela fecha (X, Cancelar, Esc, clique fora) e, nas janelas modais, o teclado (Delete, Backspace, setas, Ctrl+A, Tab) sem mexer no desenho guardado; o nome de estilo hostil no painel "Estilo do diagrama"; "Sair do workspace" e "Excluir o workspace" confirmados num workspace descartável. Escreve `acoes-janelas-<navegador>-<tema>-<largura>.md` ao lado das capturas. O app precisa de `DRAW_AUTH_MODE=dev DRAW_SIGNUP=open`. `DRAW_TEMA`, `DRAW_LARGURA` e `DRAW_SO=compartilhar,historico,…` escolhem o recorte. Com a máquina carregada (carga acima de 10) os prazos do Playwright estouram: rode uma execução por vez. |
| `exportar-imagem.mjs` | "Exportar imagem" e o worker de recorte das fontes (#492), a 1280 e 390 px nos três navegadores: sem erro de página nem worker morto, PNG, SVG e PDF com fundo Papel e Escuro legíveis (por pixel; o PDF com `pdftoppm`), fontes recortadas no SVG, teclado e como a janela fecha. `DRAW_FASE=antes` contra um app da `main`; `DRAW_SAIDA` guarda os arquivos. |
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

### Chromium e WebKit nas sessões (#501)

Os roteiros que usam `lib.mjs` aceitam `BROWSER=firefox|chromium|webkit` (padrão `firefox`: sem a variável nada muda) e
`PLAYWRIGHT_EXECUTABLE` (o executável do navegador, quando o do Playwright não abre). `montar-fluxo.mjs`,
`codigo-na-fila.mjs` e `custo-observador.mjs` já liam as duas.

Nem todo ambiente das sessões traz as bibliotecas que o Chromium e o WebKit pedem (o arm64 sem root, por exemplo, não
traz). `navegadores.sh` as prepara numa pasta fora do repositório (`NAV_DIR`, padrão `~/.cache/oute-navegadores`), sem
root e sem mexer no sistema:

```bash
scripts/browser-check/navegadores.sh            # baixa playwright-core, os três navegadores e os .deb que o ldd pede
source ~/.cache/oute-navegadores/env.sh         # PLAYWRIGHT_CORE, NAV_CHROMIUM, NAV_WEBKIT, NAV_FIREFOX e a função `navegador`
navegador webkit   node scripts/browser-check/seta-presa-ao-no.mjs
navegador chromium node scripts/browser-check/seta-presa-ao-no.mjs
# o mesmo, sem a função:
BROWSER=webkit PLAYWRIGHT_EXECUTABLE="$NAV_WEBKIT" node scripts/browser-check/seta-presa-ao-no.mjs
```

O que o script faz: instala `playwright-core` 1.66.1, baixa Chromium, WebKit e Firefox (no cache do Playwright, ou em
`PLAYWRIGHT_BROWSERS_PATH`) e abre cada um como o Playwright abriria. O que abre sozinho não precisa de mais nada: o
`NAV_*` dele fica vazio e os roteiros usam o navegador do Playwright. Para os outros, roda `ldd` nos executáveis; para
cada biblioteca que falta (`libgbm`, `libgles2`, GStreamer, WPE, `libsoup`…), acha o pacote em `Contents-<arq>.gz` do
espelho do Ubuntu, baixa o `.deb`, extrai em `NAV_DIR/root` e repete até o `ldd` não achar mais nada faltando. Escreve
`chromium.sh` e `webkit.sh` (lançadores com `LD_LIBRARY_PATH`; no WebKit, o `MiniBrowser` WPE com
`EGL_PLATFORM=surfaceless`). `navegadores.sh --so-verificar` não baixa nada: diz o que abre sozinho e, para o resto, roda
o `ldd`, lista o que falta e tenta abrir pelo lançador já preparado; sai 2 se falta biblioteca ou se algum navegador não
abre (o `ldd` não vê o que se carrega com `dlopen`). O erro de cada abertura fica em `NAV_DIR/abrir-<motor>.log`. Com root, para o que não abriu sozinho o script chama antes
`playwright install-deps` (usa o `apt` do sistema). Variáveis: `NAV_DIR`, `NAV_PLAYWRIGHT`, `NAV_MIRROR`,
`NAV_CODENAME` e `NAV_PREPARAR_TUDO=1` (prepara os três mesmo que abram sozinhos).

**O que é conferido antes de extrair um `.deb`** (#511), em toda execução, também com o que está no cache:

1. a assinatura do `InRelease` de cada pocket (`<série>`, `-updates`, `-security`), com `gpgv` e
   `/usr/share/keyrings/ubuntu-archive-keyring.gpg`, e o campo `Suite` dele;
2. o SHA256 de cada `Packages.gz` e do `Contents-<arq>.gz` contra o `InRelease`;
3. o SHA256 do `.deb` contra o `Packages`.

Sem `gpgv` ou sem o chaveiro, o script para com a mensagem. Arquivo que não confere é apagado do cache. A data do
`InRelease` não é conferida: um espelho que sirva um conjunto antigo, mas assinado pelo Ubuntu, passa. O que já foi
extraído em `NAV_DIR/root` não é conferido de novo.

**x86_64.** O `MiniBrowser` do Playwright traz parte das bibliotecas em `minibrowser-wpe/sys/lib` (`libjxl.so.0.8`, por
exemplo), que não vêm de pacote do Ubuntu `noble`; o script as põe no caminho do WebKit. Onde os três abrem sozinhos,
nada é extraído.

**O que o WebKit sem tela não mede.** O WebKit WPE rodando sem tela (`surfaceless`) não pinta como um navegador de
verdade: não use para fluidez. No [PR #490](https://github.com/renatobardi/oute-draw/pull/490) o quadro p50 ficou entre 25 e
103 ms, número de quem não desenha na tela. Serve para o que o roteiro lê do DOM, do desenho salvo e do que o servidor
devolve; tempo de quadro e de pintura se medem no Chromium ou no Firefox.

**Quando um pacote não baixa.** O script para com a mensagem `não baixou <url> (pacote <nome>)`. Em ordem: (1) rode de novo, o
cache em `NAV_DIR/cache` guarda o que já veio (se o índice ficou velho e um `.deb` deu 404, apague `NAV_DIR/cache/InRelease.*`); (2) `NAV_MIRROR=<outro espelho do Ubuntu>` (só `https://`); (3) `NAV_CODENAME=<série>` se
`/etc/os-release` não diz a certa; (4) baixe o `.deb` por outro meio, extraia com `dpkg-deb -x <arquivo> NAV_DIR/root` e rode o
script de novo; (5) o que ainda faltar vira pedido para a imagem do worker, que é do `oute-agent` (fora do escopo deste repositório).

**Versões conferidas** (Playwright 1.66.1):

| Arquitetura | Chromium | WebKit (MiniBrowser WPE) | Firefox | Sistema | Resultado |
|---|---|---|---|---|---|
| arm64 (aarch64) | 161.0.8219.4 | 27.2 | 162.0.1 | Ubuntu 26.04 (`resolute`), Node 26.15.0 | `seta-presa-ao-no.mjs` chega a "tudo ok" nos três (53 linhas `ok` em cada), num `HOME` novo, sem root |
| x86_64 (amd64) | 161.0.8219.4 | 27.2 | 162.0.1 | Ubuntu 24.04 (`noble`) | os três abrem sozinhos; com `NAV_PREPARAR_TUDO=1` e sem root, os índices conferem, os cinco `.deb` extras são extraídos e os três abrem pelos lançadores |

O script imprime a versão de cada navegador no fim, e `lib.mjs` imprime `navegador: <motor> <versão>` na saída de erro ao abrir.

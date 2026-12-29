# AGENTS.md

O oute-draw é um app colaborativo de diagramas, um backend Go com o editor `@excalidraw/excalidraw` (MIT) embutido. Roda num LXC, atrás do oauth2-proxy com login Google, e guarda o estado num Postgres compartilhado com outros apps.

## Antes de mexer

- **E2E no CI:** todo PR que muda o produto roda o roteiro de ponta a ponta (`e2e/prod`) contra a imagem do próprio PR, em 3 partes, com banco novo e sem segredo (workflow `E2E`, check `e2e completo`; lógica em `e2e/ci.sh`). PR só de documentação termina verde com o motivo escrito. Falhou: baixe o artefato `e2e-parte-<n>` e abra o relatório HTML (traz a captura da falha). Mexeu em tela ou fluxo, rode antes a parte que cobre: `docs/teste-e2e-producao.md`, seção "No CI de cada PR". Suíte ou jornada nova entra em `e2e/prod/suites/` com peso em `e2e/prod/lib/partes.mjs`; jornada que não pode rodar no CI vai para `e2e/prod/ci-puladas.json`, com o motivo.
- **Código:** `make check` é o que o CI roda (gofmt, vet, `bash -n` dos scripts, tipos do web, testes). `make vuln` é o que o workflow Vulnerabilidades roda (`govulncheck` com o Go do `Dockerfile` e `npm audit` contra a triagem em `web/audit-excecoes.json`); precisa de rede, e a triagem está em `docs/seguranca-dependencias.md`. Os testes do servidor precisam de um Postgres real em `DRAW_TEST_DATABASE_URL` e apagam as tabelas do schema de teste. Eles também precisam do `web/dist-agent` construído (`make web`, ou `cd web && npm ci && npm run build`): sem ele todo desenho feito de código responde 500 `diagram language not built`, e o `setup` dos testes para dizendo isso ([#417](https://github.com/renatobardi/oute-draw/issues/417): as falhas de `internal/server` num checkout novo eram só isso).
- **O que existe** (LXC, vhost, certificado, tenant) está declarado no `oute-catalog`. **Como se aplica** (nginx, deploy por pull, monitor, DNS, backup) está no `oute-infra-ops`. Este repositório entrega a imagem, o `deploy/compose.yaml` e o `ops/provision_lxc.sh`. O passo a passo está em `docs/deploy.md`.

## Operação em produção

As regras valem para todos os repositórios do parque e estão em `oute-infra-ops/docs/agents/operations.md`. As que mais pesam aqui:

- **Uma ação numerada por vez.** O dono roda os comandos no Mac dele; o agente não alcança o host. Diga qual saída esperar e o que significa "pare".
- **Segredos** (`DRAW_SECRET`, senha do banco, `OPENROUTER_API_KEY`) vêm do cofre e entram por `read -rs` + stdin. Nunca no chat, numa linha de comando ou num arquivo do repo. Um segredo que vazou é rotacionado.
- **Rodar o `ops/provision_lxc.sh` de novo é uma mudança em produção:** avise antes. Ele só muda o host por `lxc init/config/start`; no host, o resto é leitura (`lxc info/list`, `free`, `curl` no `/ping`, teste da porta do banco), e tudo mais roda dentro do LXC por `lxc exec`.
- **O repositório é público e não diz onde a instalação mora:** IP, nome de máquina e caminho no cofre não entram em documento, script, teste nem corpo de PR. Os valores ficam em `ops/local.env`, que o Git ignora (`ops/local.env.example`).
- **Edição manual no LXC vai para este repo no mesmo dia.** O firewall do LXC (`/etc/nftables.conf`, tabela `inet oute_draw`) é gerado pelo `ops/provision_lxc.sh`: mude o script, não o arquivo.

## Firewall do LXC

- O hook `forward` vê a porta **depois** do DNAT do Docker. Regra para um container cita a porta do container, não a publicada.
- Só o host (IP da bridge) e o monitor alcançam as portas do app. O monitor precisa do accept para o monitor de porta por LXC, gerado do catálogo; sem ele o monitor fica vermelho. Nunca abra para ele uma porta sem login.
- `LXC_FIREWALL` diz o alcance: `ports` (o padrão), `observe` ou `strict` (entrada, saída e IPv6). Mudou uma regra, rode `sudo ./ops/firewall_rehearsal.sh`; o roteiro está em `docs/deploy.md`, seção 25.
- Containers Docker do host também saem com o IP da bridge, mas a tabela `inet oute_isolation` do host os derruba antes. É ela que torna seguro liberar o host.

## App novo ou mudança de rota

Um merge no `oute-catalog` não provisiona nada. No `oute-infra-ops` é preciso aplicar `dns.yml` (inclui o `/etc/hosts` das LXCs), `vhosts.yml`, `backup.yml`, `monitoring.yml` e `draw-deploy.yml`, e depois conferir com `site.yml --check` dando `changed=0`. Em 2026-12-11 o vhost do draw estava fora do `/etc/hosts` e do plano de backup até isso ser feito.

Rota liberada no proxy tem de ser segura com o binário anterior: o proxy pode mudar antes do app, e nesse intervalo o binário que está no ar responde na rota nova. O corpo do PR que libera ou muda a rota diz o que o binário anterior responde nela (status e corpo), e confere que isso não expõe nada sem login. Em 2026-12-13, depois do [PR #65](https://github.com/renatobardi/oute-draw/pull/65), `GET /api/v1/me` respondeu 404 e `GET /mcp` devolveu a página do site até o app novo subir (medida do dispatcher, [issue #69](https://github.com/renatobardi/oute-draw/issues/69)).

## Design

- A referência visual e de comportamento das telas é `docs/design/draw-v1/` (prints, especificação e fonte do mockup). Issues do épico #8 seguem esse material; em dúvida, vale o `README.md` de lá.
- Nada na interface pode remeter ao motor de canvas usado por baixo (nome, cores, fontes, links). Abrir e salvar arquivos dele é permitido.

## Rota sem login e mensagem ao vivo

- PR que cria ou muda uma rota sem login, ou uma mensagem ao vivo, traz um teste com entrada hostil.
- O teste confere o que sai do servidor: a resposta da rota, ou o que é repassado às outras conexões.
- PR cuja tela interpreta conteúdo que convidado sem login pode escrever (por exemplo, dados do desenho e comentário de convidado) traz um teste com entrada hostil na leitura do cliente. Origem: a [primeira auditoria do PR #123](https://github.com/renatobardi/oute-draw/pull/123#issuecomment-7756820060) achou dois BLOCKING desse tipo.

## PR que muda um algoritmo sobre entrada do usuário

Vale para o PR que muda um algoritmo que roda sobre entrada do usuário (por exemplo, o layout, a leitura de PDF ou de arquivo importado). Origem: a auditoria do PR #104 mediu 30 laços que o servidor desenhava em 0,27 s na base e que estouravam o limite de 20 s no head.

- **Tempo contra a base:** o corpo do PR compara o tempo do head com o da base, com a mesma entrada hostil: a maior que o limite do servidor aceita e a de pior caso do algoritmo (por exemplo, muitos laços, muitos nós, aninhamento fundo). O corpo traz o comando, a entrada, o tempo da base e o do head. Sem a medição, o corpo diz "não medido".
- **Teste de teto:** o PR traz um teste que roda o algoritmo com essa entrada e falha se passar de um teto de tempo. O teto vem do limite que o servidor já impõe (por exemplo, o prazo da requisição), com folga para a máquina do CI, e o teste não fica no limite exato.

## PR que troca uma tela

Vale para o PR que muda uma tela da interface (o que o usuário vê ou faz em `web/`).

Mudar o desenho que o usuário vê (por exemplo, o resultado do layout) conta como mudar a tela, mesmo sem trocar componente. A linha "Sem mudança de tela: <motivo>" só vale quando a comparação de antes e depois não mostra diferença.

- **Prova do tamanho da mudança** ([decisão do Bardi, 28/12/2026](#ritmo-leve)): prove o que o PR muda e o que usa o mesmo componente, não a tela inteira. Botão, painel, largura ou tema que o PR não alcança fica de fora, sem entrar em `## Falta`. As regras abaixo valem dentro desse limite, e critério de issue escrito antes desta regra segue por ela.
- **Ações no corpo do PR:** lista as ações que o PR cria, muda ou tira, uma por linha: o que o usuário faz, o que aparece e o resultado. Cada ação é exercitada no navegador contra o head do PR, e o corpo diz o que foi clicado e o que se viu. Ação que não foi exercitada não entra como feita; vai para `## Falta`. O que está em "Ramos sem teste automático" e não foi visto na tela também vai para `## Falta`. Antes de dar o PR como pronto, confira as capturas de antes e de depois, a 1280 px e a 390 px.
- **Largura média:** elemento novo, fixo ou flutuante (por exemplo, uma barra ou um botão que flutua), é conferido também em larguras entre 768 e 1100 px, com o painel aberto e fechado. Origem: no [PR #87](https://github.com/renatobardi/oute-draw/pull/87), a barra nova da chamada cobria botões nessa faixa e não a 390 nem a 1280 px ([auditoria](https://github.com/renatobardi/oute-draw/pull/87#issuecomment-7707235439)). O corpo do PR diz as larguras e os estados conferidos; o que não foi conferido vai para `## Falta`.
- **Como a janela fecha:** a lista de ações de uma janela (diálogo ou painel que abre sobre o editor) diz como ela fecha: botão, Esc, clique fora. Cada forma é exercitada, e a que não fecha mais, ou nunca fechou, fica dita no corpo do PR. Origem: no PR #87, "Compartilhar" e a prévia de versão deixaram de fechar com clique fora, e o corpo não dizia.
- **Imagens novas:** cada imagem nova da interface (ícone, ilustração, cursor, avatar) é aberta e conferida contra a regra "nada remete ao motor de canvas", da seção "Design", inclusive cursores e avatares com a cor padrão do motor. O corpo do PR diz quais imagens foram abertas. Origem: no [PR #86](https://github.com/renatobardi/oute-draw/pull/86), as capturas publicadas mostravam cursores com a cor padrão do motor ([auditoria](https://github.com/renatobardi/oute-draw/pull/86#issuecomment-7706528878)).
- **Capturas:** só das telas que mudaram, a 1280 px e a 390 px, de antes e de depois, num tema só (os dois quando o PR muda cor), comparadas com a referência em `docs/design/draw-v1/prints/` (o print de mesmo nome, quando existir). Sem referência para a tela, o corpo diz isso. Só com app local e dados de teste: o repositório é público, e captura de dado real não entra.
  - **Sem mudança visual** (a comparação de antes e de depois não mostra diferença em nenhuma tela): o corpo do PR diz o resultado da comparação e não versiona captura.
- **Onde ficam as capturas:** em `docs/design/capturas/pr-<n>/`, onde `<n>` é o número do PR, não o da issue; a pasta se cria depois de abrir o PR, ou se renomeia antes do merge. Um arquivo por tela, tema (só quando o PR cobre mais de um), estado e largura, com o nome da tela no arquivo. Um tema só: `<tela>-<estado>-<largura>.png`, por exemplo `05-editor-exportar-depois-390.png`. Mais de um tema: `<tela>-<tema>-<estado>-<largura>.png`, por exemplo `01-home-claro-antes-390.png` e `01-home-escuro-antes-390.png`, com `<tema>` = `claro` ou `escuro`. A tela usa o nome do print em `docs/design/draw-v1/prints/` quando ele existe. Ficam commitadas no próprio PR e são mantidas depois do merge: não se remove num commit seguinte. O corpo do PR linka cada uma pelo SHA do head (`blob/<sha>/…`).
- **WebKit e teclado:** só o PR que muda pintura, exportação ou janela (diálogo ou painel que abre sobre o editor) é exercitado também no WebKit e com o teclado, com a janela aberta. Os outros usam só o Chromium. No WebKit, confira o que foi pintado (por exemplo, o fundo "Escuro" da exportação legível). Com o teclado, com a janela aberta, tecle Delete, Esc, Tab e as setas e confira que nada atrás da janela muda (o desenho não é apagado nem movido). O corpo do PR diz o navegador, o que foi teclado e o que se viu; o que não foi exercitado vai para `## Falta`. Como preparar o WebKit e o Chromium numa sessão sem root: `scripts/browser-check/README.md`, seção "Ambiente".
- **Ação que move ou redimensiona elemento:** o PR que cria ou muda uma ação assim (por exemplo, centralizar, alinhar, distribuir, redimensionar) confere o resultado no navegador com três casos: seta presa a uma forma movida, texto preso a uma forma movida ou redimensionada, e grupo. A seta presa acompanha a forma, o rótulo da seta fica no lugar e o texto preso segue o contêiner. Quando a biblioteca de canvas já tem a ação, o código usa a dela em vez de reescrever o cálculo. O corpo do PR diz os três casos exercitados e o que se viu; o que não foi exercitado vai para `## Falta`. Origem: no [PR #92](https://github.com/renatobardi/oute-draw/pull/92#issuecomment-7710357447), "Centralizar" moveu as formas e deixou a seta presa no lugar antigo, e o relatório achou o rótulo da seta deslocado e a seta sem recálculo quando a forma cresce ([issue #96](https://github.com/renatobardi/oute-draw/issues/96)).
- **Arquivo de usuário desenhado no navegador:** o PR que aceita um arquivo enviado por usuário (por exemplo, SVG, imagem ou arquivo importado) e o desenha no navegador de quem o abre traz um teste com arquivo hostil: o maior que o servidor aceita e o de pior caso de desenho (por exemplo, muitos nós, aninhamento fundo, filtros pesados). O corpo do PR mede no navegador o tempo de desenhar esse arquivo, com o comando, o arquivo e o tempo, e diz se a aba continuou respondendo; sem a medição, diz "não medido". Origem: no [PR #94](https://github.com/renatobardi/oute-draw/pull/94#issuecomment-7713001359), um SVG de poucos KB, enviado por quem tem papel de editor, derrubava a aba de quem abria a Biblioteca ([issue #96](https://github.com/renatobardi/oute-draw/issues/96)). O envio de SVG em si é a [issue #95](https://github.com/renatobardi/oute-draw/issues/95).
- Conferência por leitura, não teste automático de tela.

## Ritmo leve

Decisão do Bardi de 28/12/2026, para a prova custar o que a mudança vale. Origem: o [PR #549](https://github.com/renatobardi/oute-draw/pull/549) mudou 9 linhas de três modelos e levou horas de prova de tela, sem achar defeito confirmado, enquanto as auditorias de código do mesmo dia seguraram defeitos de verdade.

- **Mudança pequena** não passa por auditoria independente: quem coordena confere o diff, o CI verde e o critério da issue. É pequena a que tem até umas 100 linhas de código do app e não toca em rota, mensagem ao vivo, autorização, segredo, crédito, migração, dependência, workflow nem em algoritmo sobre entrada do usuário.
- **O resto** tem auditoria independente, com foco no que pode dar errado. Ela não repete a prova de tela do autor, salvo amostra.
- **Texto do PR** (link, `Refs` ou `Closes`, número trocado) quem coordena corrige na hora, sem devolver ao autor.
- **Issues pequenas e parecidas** podem ir num PR só, com um `Closes` para cada uma.
- **Não se abre PR só de prova** para tela que já está na `main`, a não ser que o Bardi peça.
- As regras de rota sem login, mensagem ao vivo e algoritmo sobre entrada do usuário não mudam.

## Issues, PRs e decisões do Bardi

As regras valem para todos os repositórios do parque e estão em `oute-infra-ops/docs/agents/operations.md`, seção "Issues, PRs and the owner's decisions" (origem: #154).

- **PR com `Refs` não fecha a issue.** Depois do merge, atualize o corpo da própria issue: o que o PR entregou e o que falta, cada item com critério de aceite. Ela continua aberta. Issue nova só quando o resto é de outra área; ela cita a origem e copia os critérios.
- **Critério marcado `[x]` exige a evidência do próprio critério.** Medição extrapolada, leitura de código no lugar de exercício ou ambiente diferente do pedido ficam `[ ]`, com o motivo no `## Falta`.
- **Decisão do Bardi fica num lugar só:** um comentário na própria issue, com o título "Decisão do Bardi (data)". A página de merge e as outras sessões citam esse comentário em vez de perguntar de novo.
- **Fora da rodada, não mexa nas issues dela.** Com uma rodada aberta, outra sessão não edita, fecha nem reabre issue que esteja na lista da rodada ou com PR aberto. Ela comenta, e o dispatcher da rodada age.

# Teste de ponta a ponta: na produção e no CI

Um roteiro que usa o Draw pela interface, como uma pessoa, do login até a exclusão do que criou. O código está em
`e2e/prod/` e roda de dois jeitos, com o mesmo roteiro:

- **Na produção**, à mão, pelo workflow **E2E produção**: entra com a sua sessão e entrega um relatório em HTML.
- **No CI, em todo PR que muda o produto**, pelo workflow **E2E**, contra a imagem construída no próprio PR, com banco
  novo e sem segredo. Está em [No CI de cada PR](#no-ci-de-cada-pr).

## Como ele não toca no que é seu

- **Workspace descartável.** O roteiro cria um workspace `e2e-<data>-<hora>`, faz tudo dentro dele e o exclui no fim.
  Os outros workspaces da conta só são lidos.
- **Guarda.** Todo pedido que escreve passa por `forbidden`, em `e2e/prod/lib/harness.mjs`, e só sai se estiver na
  lista: o workspace descartável, o perfil da conta (devolvido ao que era), a prévia de convite, os links e os tokens
  que o próprio roteiro criou. Excluir a conta, aceitar os termos, aceitar convite e as ações de admin da plataforma
  são barradas, mesmo que uma jornada peça. Autorizar um aplicativo só passa para o workspace descartável. A guarda tem teste (`e2e/prod/test/guarda.test.mjs`), e o workflow o roda
  antes de abrir o navegador.
- **Sessão conferida.** Antes de escrever, o roteiro lê `/api/me`. Com `E2E_EXPECT_EMAIL` definido, ele para se a
  sessão for de outra conta.
- **Capturas.** O nome e o e-mail de quem fez login são cobertos nas capturas e trocados no texto do relatório. Nas
  telas que podem mostrar outro workspace (o menu de troca, a volta de "Manter") o roteiro não tira captura, nem na
  falha.

## O que ele percorre

| Suíte | Jornadas |
|---|---|
| `01-sem-login` | Home nos dois temas e larguras, "Entrar" até o Google, privacidade, termos, `security.txt`, API e endereços recusados sem sessão, link que não existe |
| `02-workspace` | A sessão abre o app, criar o workspace do teste, menu de troca, endereços que não existem |
| `03-desenhos` | Novo desenho (em branco, os seis modelos, colando código), renomear, duplicar, grade e lista, busca por título e por texto, 390 px |
| `04-colecoes` | Criar, renomear, mover desenho para dentro e para fora, criar de dentro, excluir com desenho |
| `05-lixeira` | Mandar, restaurar, excluir de vez com confirmação, esvaziar |
| `06-arquivos` | Exportar nos seis formatos, importar `.draw`, `.excalidraw`, `.drawio` e PlantUML, arquivo que não é desenho |
| `07-editor` | O cartão "Comece seu desenho" (com a IA ligada); cada ferramenta, salvar e recarregar; mover e redimensionar com seta presa, texto preso e grupo; propriedades; desfazer; zoom; menu de contexto; limpar; tema; 390 px |
| `08-paineis` | Código do diagrama, estilo do diagrama, slides e apresentação (PDF e PPTX), documento, biblioteca, ícone do time (com SVG hostil), exportar imagem (PNG, SVG, PDF, teclado com a janela aberta), menu do editor |
| `09-historico` | Salvar versão com nome, prévia, restaurar, excluir |
| `10-comentarios` | Criar, responder, resolver, reabrir, excluir; comentar a partir de um elemento; marcação como texto |
| `11-compartilhar` | Link de leitura e de edição, senha curta recusada, validade, copiar, revogar; incorporação como imagem |
| `12-convidado` | Sem login: link de leitura (não escreve, nem pela API), link de edição com senha, desenho ao vivo com o membro, comentário de convidado com marcação, link revogado, expirado e de desenho na lixeira |
| `13-membros` | Lista, o último dono não sai, convite (criar, link, página do convite, cancelar) |
| `14-tokens` | Criar token, API de agentes (ler, escrever, comentar, exportar), token só de leitura, chamadas, revogar |
| `15-configuracoes` | Nome do workspace, uso e limites, estilo do time, presets de IA, ligar e desligar a IA do workspace, auditoria |
| `16-perfil` | Perfil, avatar, tema, avisos de menção, sino, a janela de excluir a conta (sem confirmar) |
| `17-dados` | Exportar o workspace (`.zip`) e os dados da conta (JSON) |
| `18-integracoes` | Página Integrações: o passo a passo de cada agente, criar o token, o teste de conexão (sem chamada e com uma chamada pelo MCP) e revogar. Autorizar um aplicativo por OAuth: endereço de volta não registrado, recusar, permitir só a leitura, prova errada, renovar, auditoria e revogar |
| `20-login` | Só no CI: o login pelo oauth2-proxy com o Google de mentira. Entrar e voltar ao endereço pedido, recarregar, segunda aba, desenho ao vivo, sair, as quatro recusas e a conta nova com o login aberto. Contra a produção é pulada |
| `99-limpeza` | Conferir que nada ficou, excluir o workspace pela tela, voltar atrás ("Manter") e excluir de novo |

Cada janela é fechada pelo botão e por Esc. O clique fora é conferido nos dois sentidos: fecha nas janelas que o app
marca para isso (Compartilhar, prévia de versão) e **não** fecha nas que têm formulário.

## O que fica depois

- **O workspace em exclusão.** O app não apaga um workspace na hora: ele fica 7 dias em "Workspaces em exclusão", nas
  Configurações dos seus outros workspaces, com o botão "Manter", e depois o servidor o apaga de vez
  ([retenção](retencao.md)). O roteiro esvazia o workspace antes de excluí-lo.
- **A marca de crédito de IA** (`ai_grant_accounts`), que por desenho do app não sai.
- **O registro do aplicativo de teste** (`oauth_clients`): o nome e o endereço de volta, sem acesso nenhum. Não há como
  apagá-lo pela tela; o servidor o remove 30 dias depois de a última conexão dele sair ([retenção](retencao.md)).
- **O log do processo**, com ids e sem conteúdo.

Uma execução interrompida pode deixar um workspace `e2e-…` ativo: a execução seguinte o exclui ao começar e diz isso
no relatório. Se a conta já tiver o máximo de workspaces, ou o servidor não deixar criar (`DRAW_SIGNUP=closed`), o
roteiro para na suíte 02 e não escreve nada.

## O que ele não cobre

- **Segunda conta, na produção:** aceitar convite, trocar papel, remover membro, sair do workspace, menção e o e-mail de menção. No CI a
  jornada `19-duas-contas` convida, aceita, troca o papel de Leitor para Editor e sai do workspace; menção e remover membro (pela tela, por quem é dono) continuam de fora.
- **IA paga:** texto para diagrama, imagem para diagrama, edição e revisão gastam crédito real.
- **Chamada de voz e de tela.**
- **Admin da plataforma** e **excluir a conta**: barrados pela guarda.
- **"Sair", na produção:** encerraria a sessão que o roteiro usa; só o endereço do link é conferido. No CI a suíte
  `20-login` clica em "Sair" numa sessão dela.
- **O Google de verdade:** a tela dele e a conta usada contra a produção. No CI o provedor é falso.
- **Convite com e-mail ligado:** criar o convite manda um e-mail de verdade. O endereço convidado é o de
  `E2E_INVITE_EMAIL`; sem ele, o da própria conta com `+e2e`. O convite é cancelado em seguida.

## Preparar (uma vez, e de novo quando a sessão vencer)

O login é do Google, e o roteiro não digita senha: ele usa uma sessão sua, guardada como segredo do ambiente
`e2e-producao` do GitHub. A sessão vale 7 dias (`OAUTH2_PROXY_COOKIE_EXPIRE`).

1. Crie o ambiente, se ele ainda não existir (o GitHub não o cria ao gravar o segredo):

    ```sh
    gh api -X PUT repos/renatobardi/oute-draw/environments/e2e-producao --jq .name
    ```

2. No navegador, com o Draw aberto e a sua sessão, abra as ferramentas de desenvolvedor, aba **Rede**, recarregue e
   clique no pedido `me`. Na aba **Headers**, em **Request Headers**, clique com o botão direito na linha `Cookie` e
   escolha **Copy value**. O valor traz os cookies da sessão de uma vez (`__Host-oute_draw=…; _oute_draw=…`).
   A coluna "Value" da aba **Cookies** não serve: ela copia só o trecho visível de um cookie.
3. No terminal, grave o segredo. O comando pede o valor e não o mostra; cole e tecle Enter:

    ```sh
    gh secret set E2E_SESSION_COOKIE --env e2e-producao --repo renatobardi/oute-draw
    ```

4. Opcional, do mesmo jeito: `E2E_EXPECT_EMAIL` (o e-mail da conta; o roteiro para se a sessão for de outra) e
   `E2E_INVITE_EMAIL` (o endereço que recebe o convite de teste).

O valor é uma credencial: não vai para conversa, issue, arquivo nem linha de comando. Se vazar, saia do Draw em todos
os navegadores e troque o `OAUTH2_PROXY_COOKIE_SECRET` ([deploy](deploy.md)), o que derruba todas as sessões.

No ambiente `e2e-producao` (Settings › Environments) dá para exigir a sua aprovação antes de cada execução.

## Rodar

Em **Actions › E2E produção › Run workflow**. Os campos:

- **suítes**: vazio roda todas; `03,07` roda só essas (a 02 e a 99 entram sempre).
- **navegador**: `chromium` é o conferido. `webkit` e `firefox` estão disponíveis e ainda não foram conferidos.

O resumo aparece na página da execução. O relatório é o artefato `relatorio-e2e`: um arquivo
`relatorio-e2e-<data>T<hora>Z.html`, sem nada de fora, com cada jornada, os passos, as capturas e a tabela de limpeza
(o que foi criado e como saiu). O artefato fica 7 dias. **O repositório é público:** quem tem conta no GitHub baixa o
artefato. Por isso o relatório não leva o seu nome, o seu e-mail nem a sessão.

**Evite rodar logo depois de um merge.** O deploy por pull troca os containers em até 5 minutos depois de a imagem ou o
`compose.yaml` mudar, e nesse intervalo o site responde 502 por alguns segundos. Quando uma jornada falha com 502, 503 ou
504 no meio, o roteiro espera o Draw voltar, apaga o que ela deixou e a repete uma vez; o relatório diz que ela foi
repetida e qual foi o primeiro erro. As suítes 02 e 99, que criam e excluem o workspace, não se repetem.

O título do relatório só diz "tudo passou" quando toda jornada rodou. Com jornada pulada ou bloqueada, ele diz quantas não
rodaram; isso não muda o resultado da execução.

A execução falha quando uma jornada falha, quando sobra algo que não foi apagado, ou quando a sessão não vale.

## No CI de cada PR

O workflow `.github/workflows/e2e.yml` (gatilho `pull_request`, token só de leitura, actions fixadas por hash) é fino de
propósito: o App dos agentes não pode mudá-lo. Ele constrói a imagem do PR e chama `e2e/ci.sh`, que decide e sobe tudo.
O check que vale é **`e2e completo`**: ele roda sempre (um job pulado conta como verde para o GitHub) e confere o
resultado de cada passo.

| Passo do `ci.sh` | O que faz |
|---|---|
| `plano` | Diz se o roteiro roda. PR que só muda `docs/` ou `.md` na raiz **não roda**: o check fica verde e o resumo escreve o motivo. Qualquer outro PR, inclusive o que só mexe em `e2e/` ou no workflow, roda em 3 partes, também em rascunho. Sem as pontas do PR para comparar, roda. |
| `parte n 3` | Cada parte tem Postgres novo (papel comum, dono do schema), o app da imagem do PR, o proxy do roteiro, o oauth2-proxy com um Google de mentira e um servidor de e-mail de teste. Roda a parte `n` das suítes. |
| `resumo` | Reprova se faltou resultado de uma parte, se nenhuma jornada rodou, se alguma falhou, se uma jornada do roteiro não rodou em parte nenhuma, se alguma pulou fora da lista, ou se uma parte passou de 10 minutos de teste. O tempo de cada parte está no resumo. |

- **Sem segredo e sem produção.** Nada vem de `secrets.*`. O banco, o app, o proxy e o e-mail são locais e somem no fim do
  job. A IA existe com uma chave de mentira, e o app não tem como sair (`HTTPS_PROXY` aponta para uma porta fechada):
  o roteiro não gasta crédito, e nenhuma chamada de IA é feita. O e-mail vai para um servidor que só guarda; o convite
  da jornada de duas contas confere que a mensagem chegou lá, e o `ci.sh` apaga a pasta no fim (ela não entra no artefato).
- **O app sobe em `DRAW_AUTH_MODE=proxy`**, como na produção, com um `DRAW_PROXY_SECRET` aleatório: ele só acredita no
  e-mail que chega com a prova do proxy, e o `ci.sh` confere isso antes do roteiro. Na maioria das suítes quem faz o papel
  do oauth2-proxy é `e2e/prod/lib/proxy.mjs`, que manda a mesma prova:
  quem leva o cookie `e2e_identidade` entra com aquele e-mail (o proxy o põe em `X-Forwarded-Email` e descarta o que o
  cliente mandar nesses cabeçalhos). Sem o cookie, só passa a lista de rotas livres que ele **lê do `deploy/compose.yaml`**
  (`OAUTH2_PROXY_SKIP_AUTH_ROUTES`), e a resposta é a do oauth2-proxy: 302 ao login para uma página, 401 para a API. Por
  isso as jornadas sem login e a de duas contas rodam. Termos e privacidade ficam ligados, e cada conta do roteiro os
  aceita ao entrar, como uma pessoa. A guarda só libera aceitar termos e convite com essa identidade posta, num app local;
  contra a produção continuam barrados.
- **O login de verdade** ([#611](https://github.com/renatobardi/oute-draw/issues/611)). A suíte `20-login` e a jornada
  "Entrar com Google" passam pelo oauth2-proxy, e não pelo proxy do roteiro:
    - A imagem e a configuração saem do `deploy/compose.yaml`, montadas pelo próprio `docker compose`. Mudou o
      `compose.yaml`, o CI roda o que vai para a produção.
    - `e2e/compose.login.yaml` troca só o que é do ambiente: a rede (a do host, sem porta publicada e sem
      `depends_on`), o endereço, o app de destino e os três endereços do provedor. A lista de e-mails e as
      credenciais são do CI, aleatórias a cada execução.
    - O provedor é `e2e/prod/lib/google.mjs`: uma página em que o teste escolhe quem entra, sem senha, e a troca do
      código pelo token. Só escuta em `127.0.0.1`. A jornada não precisa de rede externa.
    - O navegador abre o provedor por `localhost` e o proxy por `127.0.0.1`: para ele são dois sites, como o Google e o
      Draw. Assim um cookie `SameSite=Strict` reprova aqui também.
    - Como o Google, ele só volta para um endereço registrado (`E2E_GOOGLE_REDIRECT_URIS`, um por proxy) e só manda o
      e-mail a quem pediu o escopo `email`. No resto ele aceita mais que o Google (por exemplo, `approval_prompt`).
    - Sobem dois proxies: um com o login fechado (só a lista) e um com o login aberto (`DRAW_LOGIN_DOMAINS=*`).
    - O provedor falso não chega à produção: `e2e/` fica fora do contexto do build da imagem, e o `npm test` do roteiro
      falha se `deploy/` definir um dos três endereços (`e2e/prod/lib/deploy-guard.mjs`).
    - Os logs `login-fechado.log`, `login-aberto.log` e `google.log` vão no artefato da parte.
- **As partes.** `e2e/prod/lib/partes.mjs` reparte as suítes pelo peso (segundos medidos); as suítes 02 e 99 entram em
  todas as partes, e cada parte tem app e banco próprios. Suíte nova entra sozinha: sem peso, conta como 30 s, e o teste
  `partes.test.mjs` pede que se meça.
- **Puladas.** `e2e/prod/ci-puladas.json` lista as jornadas que podem pular no CI, cada uma com o motivo. Hoje está
  vazia. Pular fora da lista reprova.
- **Resultado.** Cada parte publica o artefato `e2e-parte-<n>` por 7 dias: o relatório HTML (com a captura da tela no
  momento de cada falha), o `resumo.json` e o log do app. O resumo de todas as partes está na página da execução. **O
  repositório é público:** o relatório só tem dados de teste, e o nome e o e-mail da conta são cobertos como na produção.
- **Falhou, e como ver.** Baixe o artefato da parte que falhou e abra o HTML: cada jornada traz os passos e, na que falhou,
  a captura "no momento da falha". O `app.log` diz o que o servidor viu.
- **Obrigatório na `main`.** Tornar `e2e completo` obrigatório na regra da branch é do dono, depois do primeiro verde.

Para reproduzir uma parte fora do CI, sem Docker, com um binário do app e um Postgres seu:

```sh
make web                                   # o app embute web/dist; sem ele sobe sem tela
(cd e2e/prod && npm ci && npx playwright install chromium)
go build -o /tmp/draw ./cmd/oute-draw
# O oauth2-proxy na versão que o deploy/compose.yaml fixa (aqui, v7.15.4). O `docker compose` é preciso; o daemon, não.
GOBIN=/tmp/bin go install github.com/oauth2-proxy/oauth2-proxy/v7@v7.15.4
E2E_PROXY_BINARIO=/tmp/bin/oauth2-proxy E2E_BINARIO=/tmp/draw E2E_BANCO_URL=postgres://…@127.0.0.1:5432/postgres E2E_SEM_INSTALAR=1 \
  SAIDA=/tmp/e2e-saida bash e2e/ci.sh parte 1 3      # o schema `draw` tem de existir e ser do papel
```

## Rodar contra o app local

Com o app em modo `dev` e `DRAW_SIGNUP=open` (README, "Desenvolvimento"):

```sh
cd e2e/prod
npm ci && npx playwright install chromium
npm test                                   # a guarda, o veredito, o zip, os proxies, as partes e o resumo do CI
                                           # os testes do login e do deploy/ pedem o `docker compose`
E2E_BASE_URL=http://127.0.0.1:8099 node run.mjs
```

As suítes `01-sem-login` e `20-login` e a jornada de duas contas são puladas no modo `dev`, em que todo pedido já chega
com sessão e não há outra conta nem proxy de login (o CI as roda atrás dos proxies dele). Variáveis: `E2E_SUITES`,
`E2E_BROWSER`, `E2E_OUT` (pasta do relatório), `E2E_TIMEOUT_MS`.

## Jornada nova

Uma suíte é um arquivo em `e2e/prod/suites/`, com `id`, `title` e `tests`. Cada teste recebe `t` (página, passos,
capturas) e `run` (API de apoio, registro do que foi criado). O que o teste cria entra em `run.created(...)` com a
forma de apagar; o que ele apaga, em `run.deleted(...)`. Rota nova que escreve fora de `/api/w/<workspace>/` precisa
entrar na guarda, com teste.

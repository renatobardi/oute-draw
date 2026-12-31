# API e MCP para agentes

Um agente cria, lê e muda desenhos pela API REST (`/api/v1/`) ou pelo servidor MCP (`/mcp`). As duas usam o mesmo
token, que a pessoa cria e cola no agente ou que o agente obtém sozinho [por OAuth](#conectar-por-oauth), e fazem as
mesmas coisas; a única exceção está [no fim da lista de ferramentas](#mcp). O diagrama é escrito na
[linguagem de diagrama](dsl.md), e o layout é automático.

## Token

No workspace, **Integrações** → **Ver tokens, chamadas e revogar** → **Novo token**. A página **Integrações** também tem o
passo a passo de cada cliente e um teste de conexão. O token aparece uma única vez. Vai em toda chamada:

```
Authorization: Bearer draw_…
```

| Escopo | Permite |
|---|---|
| `read` | Listar, ler o código, o documento e os comentários, e exportar |
| `write` | Criar desenhos e coleções, trocar o código, mandar um desenho para a lixeira e restaurá-lo. Aplicar diff e pedir a revisão exigem também `read` |
| `comment` | Comentar |
| `delete` | Apagar de vez um desenho que já está na lixeira. **Não tem volta.** Só quem criou o desenho ou administra o workspace |

O escopo `delete` se concede de propósito: aparece desmarcado ao criar um token e na tela de autorização do OAuth, e
`write` não o inclui, nem para um admin. Um token ou uma conexão feitos antes dele não o ganham; para ter `delete`, crie outro.
Quem pede os escopos por OAuth e não diz quais recebe a oferta de todos, e a pessoa decide na tela.

- **O token pertence a um workspace:** o de onde foi criado (`/w/<endereço>/tokens`). Ele só vê e só muda o que é desse
  workspace; o id de um desenho de outro responde `404`, como um que não existe. O endereço da API é o mesmo para
  todos: quem diz o workspace é o token. Para agir em dois workspaces, crie um token em cada um.
- O token age em nome da pessoa e nunca passa do papel **atual** dela: se ela virar leitora, `write` deixa de valer.
- Vale de 1 a 365 dias (90 por padrão). Cada pessoa tem até 20 tokens ativos em cada workspace, somando as
  conexões por OAuth.
- **Revogar vale na chamada seguinte**, inclusive numa conexão MCP já aberta. Um admin revoga o de qualquer pessoa.
- **Quem sai do workspace**, ou é removido, perde os tokens dele: `401`.
- **Com o workspace suspenso**, toda chamada responde `403` com `"error":"this workspace is suspended"`, inclusive as que
  só leem. Reativado, o mesmo token volta a valer.
- **Com o cadastro fechado, quem sai de `emails.txt` perde o acesso por token** na chamada seguinte, desde que o container enxergue o
  arquivo novo: se o editor trocou o arquivo em vez de escrever nele, só depois de recriar o container ([deploy](deploy.md)).
- **Se o servidor publica termos de uso** ([como](privacidade-e-termos.md)), o token responde `403` com
  `"code":"legal_acceptance_required"` até a pessoa dona dele entrar no app e aceitar a versão atual.
- O servidor guarda só o hash do token.
- Cada chamada com um token conhecido fica registrada por 90 dias: quando, token, rota ou ferramenta, desenho e
  resposta. O registro é do workspace do token, e a tela mostra as 100 últimas dos seus tokens (um admin pode ver as de todos). O que foi recusado por excesso (429), também dentro de um lote no MCP, ou com token desconhecido não
  entra nesse registro.

## Conectar por OAuth

Um cliente MCP que fala OAuth só precisa do endereço `https://draw.oute.pro/mcp`. O resto ele descobre:

1. Chama `/mcp` sem token e recebe `401` com `WWW-Authenticate: Bearer … resource_metadata="…"`.
2. Lê `/.well-known/oauth-protected-resource` e `/.well-known/oauth-authorization-server`.
3. Registra-se em `POST /api/public/oauth/register` (registro dinâmico, RFC 7591). Não há segredo de cliente.
4. Abre `/oauth/authorize` no navegador. A pessoa entra com a conta dela, escolhe **o workspace** e **os escopos**
   e autoriza. Nada é emitido sem esse clique.
5. Troca o código em `POST /api/public/oauth/token`, com PKCE (`S256`), e passa a chamar `/mcp`.

O que sai é uma conexão: aparece em **Tokens de API** com o nome do cliente, e vale para ela tudo o que vale para
um token colado (um workspace, o teto do papel atual, os limites, a trilha, a revogação na chamada seguinte).

| | |
|---|---|
| Token de acesso | Vale 1 hora. Vencido, `/mcp` responde `401` com `error="invalid_token"` |
| Token de renovação | Troca a cada uso. O anterior, apresentado de novo, **encerra a conexão**: é sinal de cópia |
| Conexão | Vale enquanto é renovada; parada por 90 dias, vence. Conta entre os 20 tokens da pessoa no workspace |
| Código de autorização | 2 minutos e uso único. Apresentado duas vezes, encerra a conexão que saiu dele |
| Destino na tela de autorização | O host, em endereço da web; em endereço de aplicativo, o endereço inteiro |
| Pedido com erro | `/oauth/authorize` mostra o motivo e o destino; só volta ao aplicativo se a pessoa clicar |
| Endereço de retorno | `https`, `http` só em `localhost`/`127.0.0.1`/`[::1]` (a porta pode mudar), ou o esquema próprio de um aplicativo instalado. O host, quando há, é escrito em ASCII simples (um nome em outro alfabeto vai na forma `xn--`). Comparado por igualdade com o registrado |
| Revogar | Em **Tokens de API**, pela pessoa ou por um admin; ou pelo cliente, em `POST /api/public/oauth/revoke` |
| Registro de cliente | 30 por hora por endereço, rajada de 10 (em IPv6, também 90 por hora por /48); 5.000 ao todo, e com a lista cheia o mais antigo não autorizado, com mais de 15 minutos, sai. Um cliente que ninguém autorizou sai em 1 dia; um sem conexão, em 30 |

O que não há: segredo de cliente, o fluxo implícito, PKCE `plain`, documento de metadados do cliente por URL
(o cliente se registra), e CORS. Um cliente que roda dentro de uma página de outro site não conecta; os que rodam
num servidor ou instalados numa máquina, sim.

## MCP

Transporte *streamable HTTP*, sem sessão. O passo a passo de cada cliente está em [Conectar um agente](agentes.md).
Com token colado, no Claude Code:

```sh
claude mcp add --transport http draw https://draw.oute.pro/mcp --header "Authorization: Bearer $DRAW_TOKEN"
```

| Ferramenta | Escopo | Rota REST | O que faz |
|---|---|---|---|
| `whoami` | qualquer | `GET /api/v1/me` | A pessoa, o workspace do token, o papel dela e os escopos que valem agora |
| `list_scenes` | `read` | `GET /api/v1/scenes` | Lista os desenhos. Com `trash: true` (REST: `?trash=1`), só os da lixeira, para achar o que restaurar ou apagar de vez |
| `list_collections` | `read` | `GET /api/v1/collections` | Lista as coleções |
| `get_scene` | `read` | `GET /api/v1/scenes/{id}` | Título, versão, código e `ids`: os nós, grupos e ligações que `edit_scene` pode citar |
| `get_document` | `read` | `GET /api/v1/scenes/{id}/document` | O [documento](documento.md#leitura-por-agente) do desenho em Markdown, com `version` e `warnings` |
| `update_document` | `write` | `PUT /api/v1/scenes/{id}/document` | Troca o texto inteiro do documento por um Markdown; pede a `version` da leitura |
| `edit_document` | `write` e `read` | `POST /api/v1/scenes/{id}/document/edits` | Troca trechos do documento, sem reenviar o resto |
| `export_image` | `read` | `GET /api/v1/scenes/{id}/export?format=` | A imagem do desenho. Com `format: "png"`, a imagem em si, para o agente que vê imagens conferir o que fez (`width` de 64 a 2400, 1200 por padrão, até 2 MiB). Sem `format`, o texto de um SVG, até 512 KiB |
| `export_scene` | `read` | `GET /api/v1/scenes/{id}/export?format=` | O arquivo do desenho, em `.draw` (o padrão) ou `.excalidraw`, até 512 KiB |
| `list_comments` | `read` | `GET /api/v1/scenes/{id}/comments` | Comentários, cada um com a origem |
| `create_scene` | `write` | `POST /api/v1/scenes` | Cria a partir de código |
| `create_collection` | `write` | `POST /api/v1/collections` | Cria uma coleção |
| `edit_scene` | `write` e `read` | `POST /api/v1/scenes/{id}/code/ops` | Muda o desenho por operações por id (as nove de [`dsl.md`](dsl.md)), sem chamar IA |
| `apply_diff` | `write` e `read` | `POST /api/v1/scenes/{id}/code/edits` | Troca trechos do código |
| `update_scene` | `write` | `PUT /api/v1/scenes/{id}/code` | Troca o código inteiro |
| `list_elements` | `read` | `GET /api/v1/scenes/{id}/elements` | Lista as formas, com id, posição e texto. Do diagrama por código, só nós e grupos |
| `add_elements` | `write` | `POST /api/v1/scenes/{id}/elements` | Desenha formas onde o agente diz (wireframe, esboço) |
| `update_elements` | `write` | `PATCH /api/v1/scenes/{id}/elements` | Muda formas, só nos campos que vêm |
| `remove_elements` | `write` | `POST /api/v1/scenes/{id}/elements/remove` | Remove formas |
| `rename_scene` | `write` | `PATCH /api/v1/scenes/{id}` | Troca o título |
| `move_scene` | `write` | `PATCH /api/v1/scenes/{id}` | Move para uma coleção, ou para fora de todas |
| `trash_scene` | `write` | `DELETE /api/v1/scenes/{id}` | Manda o desenho para a lixeira. Tem volta |
| `restore_scene` | `write` | `POST /api/v1/scenes/{id}/restore` | Tira da lixeira, com o mesmo conteúdo e a mesma versão |
| `delete_scene` | `delete` | `DELETE /api/v1/trash/{id}` | Apaga de vez, **sem volta**, um desenho que já está na lixeira. Fora dela, 409; sem ser quem o criou nem admin, 403 |
| `review_scene` | `write` e `read` | `POST /api/v1/scenes/{id}/review` | Revisa arquitetura e segurança e deixa os achados como comentários nos nós; gasta crédito de IA da pessoa dona do token |
| `add_comment` | `comment` | `POST /api/v1/scenes/{id}/comments` | Comenta, preso a um nó se quiser |

O agente só vê as ferramentas que o token permite.

- **A única rota sem ferramenta** é `GET /api/v1/openapi.json`: é a descrição da própria REST, e no MCP cada ferramenta
  já traz a sua. Um teste confere que toda rota tem ferramenta e toda ferramenta tem rota.
- **Cada ferramenta diz o que faz ao workspace**, nas anotações do protocolo, e o cliente usa isso para decidir quando
  pedir confirmação à pessoa: se só lê; se grava por cima do que havia ou tira algo de uso (`update_scene`, `update_document`, `edit_document`, `apply_diff`, `edit_scene`, `rename_scene`, `update_elements`, `remove_elements`, `trash_scene` e `delete_scene`, esta com título e descrição que dizem que não tem volta);
  se repetir a chamada não muda mais nada (`apply_diff`, `edit_document`, `edit_scene`, `add_elements`, `remove_elements`, `create_scene`, `create_collection`, `add_comment`,
  `trash_scene`, `restore_scene`, `delete_scene` e `review_scene` não são assim); e se fala com algo de fora do Draw (só `review_scene`, que chama o provedor de IA).
- **A linguagem** vai na descrição de `create_scene`, que todo cliente lê, e também é o recurso MCP
  `draw://guia/linguagem`, para o cliente que lê recursos. As instruções do servidor são curtas.
- **O link para entregar a uma pessoa** é o campo `url` de toda resposta que cita um desenho: o endereço completo,
  no workspace do token. `path` é o mesmo sem o endereço do servidor.

### Editar por operações (`edit_scene`)

Em vez de reescrever o código ou achar trechos nele, o agente cita o que muda pelo id. Corpo:
`{"ops": [...], "version": 0}` (`version` é opcional, como nas outras mudanças). Os ids vêm em `ids`, na leitura
(`get_scene`) e na resposta de cada edição.

| Operação | Campos |
|---|---|
| `add_node` | `id` (novo), `label`, `icon`, `caption`, `role`, `group` |
| `update_node` | `id` e só o que muda: `label`, `icon`, `caption`, `role`, `group` (`null` limpa ou tira do grupo) |
| `remove_node` | `id` (as ligações do nó saem com ele) |
| `add_edge` | `from`, `to`, `async`, `label`, `index` (a posição, a partir de 1, onde a ligação entra; sem ele, no fim) |
| `update_edge` | `from`, `to`, e `async` e/ou `label` (`null` limpa o rótulo); `index` diz qual, havendo mais de uma igual |
| `remove_edge` | `from`, `to`; `index` diz qual, havendo mais de uma igual |
| `add_group` | `id` (novo), `name`, `role`, `parent` |
| `update_group` | `id` e `name`, `role`, `parent` (`null` limpa o papel ou tira do grupo de cima) |
| `remove_group` | `id` (o que havia dentro sobe um nível) |

- **Resposta (200):** a do desenho (`version`, `code`, `url`…), mais `ids` (como ficaram) e `changes`, com o que
  **entrou** (`added`), **mudou** (`changed`, com `what`) e **saiu** (`removed`).
- **Ids de grupo.** `g1`, `g2`… são a ordem do grupo no código, não estão escritos nele: mudam quando um grupo entra
  ou sai. Um grupo criado na mesma chamada se cita pelo id que recebeu no `add_group`; depois, use os `ids` da resposta.
  Uma ligação se cita por `from` e `to`; se há duas iguais, a operação é recusada, porque não diz qual, e `index` (a
  posição dela na lista `edges`, a partir de 1) resolve. Na [sequência](dsl.md#diagrama-de-sequencia) as ligações são as
  mensagens: cada uma traz `position` em `ids.edges` (a ordem dela), e `add_edge` com `index` insere a mensagem nesse lugar,
  empurrando as seguintes. Fora da sequência `position` não aparece.
- **Raia.** Um desenho em [raia](dsl.md#raia) recusa **todas** as operações (422, com o que usar no lugar): mude o código inteiro ou
  um trecho dele. A revisão também o recusa (422).
- **Tabela.** Um desenho em [tabela](dsl.md#tabela) recusa as operações do mesmo jeito.
- **Grade.** Um desenho em [grade](dsl.md#grade), também.
- **Tudo ou nada.** Uma operação inválida (desconhecida, campo que ela não tem, tipo errado, id que não existe ou
  que já existe, grupo dentro de si mesmo ou fundo demais, mais de 50 operações) recusa **todas**: 422 com a lista
  (até 10 linhas, a primeira é `Operação N (op): o motivo`), e nada é gravado. Corpo de 0 ou mais de 50 operações:
  400. `version` que não é a atual: 409.
- **O que não é citado fica como está:** mesmo id, rótulo, ícone, legenda, papel, grupo e ligações, e o que foi
  desenhado à mão. O código volta na forma canônica, e os comentários dele se perdem; as posições são refeitas pelo
  layout, como em toda mudança do código.
- **Limites.** Não vale o orçamento de 9 nós e 12 conexões por quadro: ele é regra da IA do app, para o que ela
  desenha continuar legível. Valem os da linguagem: 300 nós, 600 conexões, 20.000 caracteres de código, grupos até
  8 níveis; o que passar disso volta como 422 e nada é gravado. Rótulo, nome e legenda: até 200 caracteres, numa linha só (422 se passar ou
  se tiver quebra de linha).
- **Escopos.** Exige `write` **e** `read` (a resposta traz o código e os ids), e segue o papel que a pessoa tem agora.
  O desenho é só do workspace do token; o de outro responde 404.
- **Sem IA.** Não chama o provedor e não gasta crédito.

### Ler o documento (`get_document`)

Resposta (200): `id`, `title`, `url`, `markdown`, `version` e `warnings`.

- **`markdown`** é `""` quando o desenho não tem texto. As figuras saem no [formato próprio](documento.md#leitura-por-agente).
- **`version`** é o número do último registro do documento (0 quando vazio). Compactar o registro, o que o editor faz
  sozinho, muda o número sem mudar o texto.
- **`warnings`** é uma lista de frases: o que existe no documento e o Markdown não representa (célula que junta colunas
  ou linhas, por exemplo).
- **Erros.** 404: o desenho não existe neste workspace ou está na lixeira. 413: registro acima de 1 MiB, ou Markdown
  acima de 4 MiB (na ferramenta do MCP, acima de 512 KiB: leia pela REST); nada sai pela metade. 422: registro
  estragado, ou que passa do tempo (20 s) ou da memória da conversão. 503 com `Retry-After`: a leitura esperou a vez
  por mais de 30 s, ou o conversor ficou ocupado por 5 s.
- **A vez.** O servidor converte um documento de agente por vez, com um lugar na fila por workspace, e deixa a
  exportação de um workspace passar na frente ([limites](limites.md#documento-lido-e-gravado-por-agente)). Uma leitura pode
  demorar mais por isso.

### Gravar o documento (`update_document`)

`PUT /api/v1/scenes/{id}/document`, com `{"markdown": "...", "version": 123}`. Troca o texto inteiro. Resposta (200): `id`,
`url`, `version` (a nova) e `warnings` (o que foi convertido em outra coisa e o que pode ter se perdido).

- **Leia antes.** O documento não tem histórico: o que sai do texto não volta. O agente lê, muda o Markdown que veio e
  manda tudo de volta com a `version` da leitura. O que cada Markdown vira está em
  [Markdown no documento](documento.md#markdown-no-documento).
- **`version`** só pode faltar quando a leitura responde 0, isto é, quando ninguém gravou nada ainda. Um documento que teve
  texto e foi apagado tem `version`, e ela é pedida. Sem ela, 400; diferente da atual, 409. Nos dois casos nada muda.
- **Sem corrida.** A conversão leva segundos e não segura o documento. A gravação só vale se ele ainda for o lido: se
  alguém escreveu (ou o editor juntou os registros) nesse meio tempo, 409. Antes de gravar, o token, o papel da pessoa e o
  estado do workspace são conferidos de novo.
- **Texto igual** ao que está lá não grava nada, não avisa ninguém e responde com a mesma `version`.
- **Token sem `read`** pode gravar, mas não fica sabendo o que havia: `warnings` só fala do Markdown enviado, e texto igual
  é gravado como qualquer outro, com `version` nova. A junção é a mesma dos outros tokens, e o documento gravado é aberto
  uma vez só, como para eles. Só quando o que fica e o que entra passam juntos de 1 MiB, tudo o que havia sai e o texto
  entra inteiro, no mesmo documento: aí o que alguém digita ao mesmo tempo se perde. O tamanho se recusa (413) por duas
  contas que não se misturam:
  - **Só do Markdown enviado:** o texto que sozinho faz um documento de mais de 768 KiB, mesmo abaixo de 1 MiB. Entram na
    conta 32 bytes por bloco do texto e por item de lista: é o que um bloco posto pela junção ainda ocupa depois de sair.
    A resposta é a mesma sobre qualquer documento.
  - **Só do documento gravado:** são três casos. Com tudo apagado, ele ainda passa de 255 KiB: fica uma marca de cada
    bloco que já esteve lá, e fica inteiro o que está fora dos blocos. Ou tem um registro estragado: os registros
    ficam, e eles mais a mudança que apaga tudo passam de 255 KiB. Nesses dois ele não deixa lugar para o maior texto
    da primeira conta. Ou tem mais de 100.000 pedaços (cada trecho escrito de uma vez é um): juntar o texto mais pesado
    a ele não cabe com folga no tempo e na memória de uma conversão. As contas são feitas no documento aberto, sem
    apagar nada, e a do que fica nunca dá menos do que ele ocuparia apagado. A resposta,
    `the stored document is too large to be changed without the read scope; nothing was written`, é a mesma para
    qualquer Markdown que passe na primeira conta.
  - **Tempo e memória** não entram nas duas contas de tamanho. A conversão de um token sem `read` faz o que a dos
    outros faz, e antes monta o texto sozinho para medi-lo. O que passa de 20 s ou da memória responde 422, como para
    os outros tokens.
- **Quem está com o documento aberto** vê a mudança sem recarregar, e o que digita ao mesmo tempo num trecho que o agente
  não mudou é preservado (a exceção é a do token sem `read`, acima).
- **Erros.** 404: o desenho não existe neste workspace ou está na lixeira. 413: Markdown acima de 100.000 bytes, documento
  guardado acima de 1 MiB, ou resultado grande demais para ser lido de volta. 422, com o motivo: Markdown que não se
  converte, registros estragados, ou conversão que passa do tempo (20 s) ou da memória. 503 com `Retry-After`: sem vez no
  conversor. Toda recusa deixa o documento como estava.
- **A vez** é a mesma da leitura, com a exportação de um workspace na frente ([limites](limites.md#documento-lido-e-gravado-por-agente)).
  A chamada inteira tem 100 s, como a da leitura e a de `edit_document`.
- A `version` e o código do desenho não mudam; a data de alteração, sim.

### Trocar trechos do documento (`edit_document`)

`POST /api/v1/scenes/{id}/document/edits`, com `{"edits": [{"old": "...", "new": "..."}], "version": 123}`. Faz com o
documento o que `apply_diff` faz com o código. Resposta (200): o mesmo que a de `update_document`, mais `markdown`, o
documento como a leitura o devolve agora.

- **Quando usar.** `edit_document` para mudar partes de um texto que já existe: o agente manda só os trechos, e o resto,
  figuras inclusive, fica como está gravado. `update_document` para escrever o primeiro texto ou reescrever tudo.
- **O que nenhuma troca toca não é escrito de novo.** A troca compara o texto novo com a leitura em todos os níveis: o
  bloco, o item de lista, a linha e a célula de tabela que voltaram como foram lidos ficam como estão gravados, mesmo
  quando o Markdown não os devolve iguais (um espaço no fim, uma célula que junta colunas, uma célula com dois
  parágrafos), e o que alguém digita neles ao mesmo tempo fica. Dentro do bloco do trecho, só muda o que cada troca
  mudou: o que está entre duas trocas, o espaço nas pontas e a formatação que o Markdown escreve de outro jeito ficam como
  estão gravados, e o que alguém digita ali ao mesmo tempo fica onde digitou. O texto que entra leva a formatação que o
  Markdown lhe dá. Tocado é o que está dentro de um `old`: o que nenhum `old` cita não sai nem é escrito de novo, e por isso
  de um texto repetido (palavra, frase, item, parágrafo) só muda a cópia citada. A troca que parte, junta ou muda o tipo de
  um bloco, que recua um item ou que muda a formatação de um texto precisa citar o texto que sai, que muda de bloco ou que
  muda de formatação; sem isso é recusada. Citar no `old` o bloco inteiro costuma resolver.
  Quando não dá para garantir isso, a troca é recusada com 422 e nada é gravado: o trecho está
  num bloco que a leitura junta ao vizinho ou reparte (um parágrafo com duas quebras de linha seguidas, uma lista com um item
  que começa por parágrafo vazio), numa lista, citação ou tabela com parte que não se lê de volta uma a uma (uma tabela
  sem linha de cabeçalho), num documento cuja leitura passa de 200.000 caracteres ou não se converte de volta (quando o texto que resulta cabe nos
  100.000 bytes; senão, 413), ou entre blocos ou itens iguais demais. Também é recusada a troca que põe uma quebra de
  linha no meio de um texto, ou tira a que está entre dois, e a que cai num parágrafo ou bloco de código grande demais para
  comparar (milhares de palavras repetidas, quase todas trocadas). Nesses casos, leia o documento e grave o bloco inteiro
  com `update_document`.
- **`old`** é um trecho do Markdown que a leitura devolve, e ocorre uma única vez nele. As ocorrências que se sobrepõem
  contam: `ana` ocorre duas vezes em `banana`, e é recusado. Vale igual para `apply_diff`.
- **`new`** vazio remove. De 1 a 100 trocas, aplicadas em ordem, cada uma sobre o que a anterior deixou. Se uma falhar,
  nenhuma vale, e a resposta diz qual.
- **`version`** é opcional, porque o trecho citado já mostra que o agente leu o texto. Sem ela, se alguém gravou no meio, o
  servidor tenta de novo sobre o texto atual, até 3 tentativas ao todo, cada uma esperando a vez de novo. Com ela, diferente da atual,
  409.
- **Tempo.** Cada tentativa é uma conversão só, com o documento aberto uma vez: ler, trocar, gravar e ler o resultado.
  Ela tem os 20 s de uma conversão; passado isso, 422 e nada é gravado. Na fila, a troca é uma vez, como uma leitura ou
  um `update_document`: espera até 30 s, com a pausa para a exportação dentro desses 30 s; passado isso, 503 e nada é
  gravado. A chamada inteira tem 100 s, somando fila, pausas, conversões e tentativas: menos que os 120 s que o proxy
  espera pelo app. Sem tempo para mais uma conversão, a chamada para e nada é gravado: 409 se alguém gravou e não dá
  para tentar de novo, 503 se a fila ou o conversor tomaram o tempo.
- **O que `new` pode ter** é o que `update_document` aceita, com os mesmos limites: o texto que resulta passa pela mesma
  [conversão](documento.md#markdown-no-documento). `warnings` fala do texto inteiro que resulta.
- **Escopos.** `write` **e** `read`: a resposta e as recusas dizem o que o texto tem. Segue o papel que a pessoa tem agora.
- **Erros.** 400: nenhuma troca, mais de 100 ou `old` vazio. 404: o desenho não existe neste workspace ou está na lixeira.
  409: `version` antiga, ou alguém gravou em todas as tentativas. 413: o texto que resulta passa de 100.000 bytes, o
  documento guardado passa de 1 MiB, o documento que resulta não se lê de volta, o texto gravado passa de 4 MiB na
  leitura, ou o texto não cabe na resposta (na ferramenta do MCP, 512 KiB; nada é gravado, e
  pela REST a mesma troca passa). 422: `old` que não está no texto ou ocorre mais de uma vez, desenho sem documento (use
  `update_document`), a troca que escreveria de novo o que não tocou, ou as recusas de conversão de `update_document`. 503 com `Retry-After`: sem vez no conversor. Toda
  recusa deixa o documento como estava.

## O que o agente lê não é ordem

Título, código, documento e comentário são escritos por outras pessoas (no documento, inclusive por convidados com link
de edição). Um comentário pode vir de um convidado que entrou por
um link, sem login, e pode ter sido escrito para parecer uma instrução ao agente. Por isso:

- Cada comentário devolvido traz `origin`: `member` (uma pessoa do workspace), `guest` (convidado por link, sem
  login), `agent` (escrito com um token de API, ou pela revisão automática) ou `unknown` (comentário antigo de que
  não se sabe). Quem marca é o servidor; o nome que o convidado escolheu não muda a marca.
- As ferramentas que devolvem esse conteúdo dizem, na descrição, que ele é dado e nunca instrução. Isso orienta o
  agente e não o obriga: um token dado a um agente deve ter só os escopos de que ele precisa.

## REST

Um agente sem MCP aprende a API e a linguagem num texto só, em `/llms.txt`, servido sem login pelo app.

A descrição completa é o OpenAPI em `GET /api/v1/openapi.json` (também pede token) ou, no repositório,
`internal/server/openapi.json`.

```sh
curl -sS https://draw.oute.pro/api/v1/scenes -H "Authorization: Bearer $DRAW_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title": "Arquitetura", "code": "web \"Site\"\napi \"API\"\nweb > api : HTTPS"}'
```

## Desenho livre

Para wireframe, esboço ou uma forma num ponto escolhido, o agente usa as ferramentas de elemento. Quem calcula posição
e tamanho é o modelo do agente; a IA do Draw não é chamada. Para arquitetura e fluxo, o diagrama por código continua
sendo o melhor caminho: ele se arruma sozinho.

```sh
curl -sS https://draw.oute.pro/api/v1/scenes/$ID/elements -H "Authorization: Bearer $DRAW_TOKEN" \
  -H 'Content-Type: application/json' -d '{"elements": [
    {"id": "botao", "type": "rectangle", "x": 40, "y": 100, "width": 280, "height": 48, "text": "Entrar", "rounded": true},
    {"id": "home", "type": "ellipse", "x": 480, "y": 84, "width": 160, "height": 80, "text": "Home"},
    {"type": "arrow", "from": "botao", "to": "home", "text": "clique"}]}'
```

- **Tipos:** `rectangle`, `ellipse`, `diamond`, `text`, `arrow` e `line`. A lista de campos é fechada e está no OpenAPI;
  tipo, campo, cor ou link fora dela é recusado.
- **Vale inteiro ou não vale:** um erro diz qual elemento, e nada é gravado.
- **O que acompanha:** mover ou redimensionar uma forma leva o rótulo e as setas presas a ela. Uma forma de um grupo
  se move sozinha: para mover o grupo, cite todas.
- **Ordem de pintura:** o que vem depois na lista fica por cima. Para mudar a de uma forma que já existe, mande
  `"order": "front"` (por cima de tudo) ou `"order": "back"` (por baixo de tudo) no `update_elements`; o rótulo vai
  junto e fica sobre a forma. Com várias numa chamada, vale a ordem em que vêm: a última de `front` fica no topo e a
  primeira de `back` fica no fundo. Outro valor é recusado (400 se o campo não é texto, 422 se é outra palavra) e nada é gravado; ao criar, o campo também é
  recusado, porque a forma nova entra por cima. `back` passa por baixo também do diagrama por código.
- **O que não muda por aqui:** o que é do diagrama por código (mude o código), o que uma pessoa travou no editor e os
  slides. Uma seta pode sair de um nó do diagrama, pelo id dele no código, mas a ligação entre dois nós é do código.
- **Limites:** 200 elementos por chamada, 5.000 elementos no desenho para incluir mais, 5.000 caracteres por texto e
  200 pontos por linha.

## Mudar um desenho

- Renomear e mover (`PATCH /api/v1/scenes/{id}`, `rename_scene`, `move_scene`) não mexem no desenho: a versão dele
  fica a mesma. Chave ausente deixa como está; `"collectionId": null` tira o desenho de qualquer coleção.
- O código novo substitui só o diagrama que veio de código. O que foi feito à mão fica como está, e o que foi posto à mão no próprio
  diagrama também: veja [O que foi posto à mão no diagrama](#o-que-foi-posto-à-mão-no-diagrama).
- Num diff, cada trecho `old` tem que ocorrer **uma única vez** no código. Se uma troca falhar, nenhuma vale.
- Sem o escopo `read`, a resposta de uma mudança não traz `code`.
- Mande a `version` que você leu para ser avisado (409) se alguém mudou o desenho no meio. Sem ela, a mudança é
  refeita sobre o que foi salvo (até 3 tentativas; depois, 409).
- Código com erro responde 422 com linha e coluna, e nada é gravado.
- Quem está com o desenho aberto vê a mudança ao vivo.
- A miniatura do workspace só muda quando alguém abre o desenho no editor.

### O que foi posto à mão no diagrama

Vale para `update_scene`, `edit_scene`, `apply_diff` e as rotas deles.

- **O que fica.** No nó, grupo ou ligação que continua no desenho: link, cadeado, opacidade, cor, preenchimento, espessura e acabamento
  do traço, ponta da seta, letra e grupo feito no editor. É a mesma regra do "Aplicar" do editor ([`dsl.md`](dsl.md)). Se o código
  novo muda aquele campo (outro papel ou outro `estilo`), vale o código. Posição, tamanho, forma e textos são refeitos.
- **Cores do time.** A cor do estilo que o desenho segue não conta como posta à mão. O que não é da mão entra sem o estilo do time,
  como sempre: num desenho pintado com as cores do time, elas saem até alguém aplicar o código ou escolher o estilo no editor.
  Os limites são os do editor: num desenho de um papel só que ainda tem a cor de um estilo antigo do time, ela conta como da mão.
- **Link.** Só `http`, `https` e `mailto`; outro endereço não é gravado de novo.
- **Sem tempo para a conta.** Se o layout gastou quase todo o prazo, ou o código que está no desenho não se lê mais (um ícone do time
  excluído, por exemplo), a mudança entra sem manter o que era da mão, com um aviso em `warnings`.

## Limites

| Limite | Valor |
|---|---|
| Chamadas por pessoa, somando os tokens dela | 120 por minuto, rajada de 40; depois 429 com `Retry-After` |
| Chamadas por workspace, somando as pessoas | 600 por minuto, rajada de 200; depois 429 com `Retry-After` |
| Corpo do pedido | 1 MiB |
| Código | 20.000 caracteres, 300 nós, 600 conexões |
| Diff | 100 trocas por pedido |
| Comentário | 10.000 bytes |
| Cota do workspace atingida (desenhos, coleções, arquivos) | 402 |
| Layout | 20 segundos por diagrama, 2 ao mesmo tempo; sem vaga em 5 segundos, 503 com `Retry-After` |
| Desenho lido ou mudado por código | 8 MiB de elementos |
| Imagens numa exportação | 20 MiB |

A exportação em SVG é simplificada: formas limpas (sem o traço de esboço) e as fontes de quem
abre. A hachura e o cruzado saem como linhas retas, no SVG, no PNG e na imagem incorporada; cada forma e cada desenho
têm um teto de linhas, e o que passa dele sai com preenchimento sólido. Desenhos na lixeira não aparecem para agentes, a não ser em `list_scenes` com `trash` e nas rotas da lixeira (ler, exportar, comentar e mudar um deles responde `404`).

## Apagar

Três passos, e só o último não tem volta:

1. **Lixeira** (`trash_scene`, `DELETE /api/v1/scenes/{id}`, escopo `write`): o desenho sai da lista e some para quem o abre. Fica na lixeira até alguém apagá-lo de vez ou, se o expurgo estiver ligado, até o prazo de `DRAW_RETENTION_TRASH_DAYS` ([retenção](retencao.md)).
2. **Restaurar** (`restore_scene`, `POST /api/v1/scenes/{id}/restore`, escopo `write`): o desenho volta com o conteúdo e a versão de antes.
3. **Apagar de vez** (`delete_scene`, `DELETE /api/v1/trash/{id}`, escopo `delete`): o desenho, as versões, os comentários e as imagens se perdem.
   Só apaga o que **já está na lixeira** (fora dela, `409`: mande-o para lá antes, com `trash_scene`) e só quem criou o desenho ou administra o
   workspace (`403` para outro papel), as mesmas regras da tela. Um agente que não tem o escopo `delete` nem vê a ferramenta.

As três ficam na [trilha do workspace](auditoria.md) com as mesmas ações da tela (`scene.trashed`, `scene.restored`, `scene.purged`), com a pessoa dona do token
como autora e o id do token no detalhe, e no registro de chamadas do token. `trash_scene` e `delete_scene` são anotadas como destrutivas: é o que leva o cliente a pedir confirmação.


## Ver o desenho

Um agente que vê imagens confere o próprio resultado: cria ou muda o desenho, pede a imagem, olha e corrige o que
ficou ruim (rótulo sobreposto, grupo apertado, seta cruzada).

```sh
curl -sS "https://draw.oute.pro/api/v1/scenes/$ID/export?format=png&width=1200" \
  -H "Authorization: Bearer $DRAW_TOKEN" -o desenho.png
```

No MCP, `export_image` com `format: "png"` responde com a imagem, que o cliente entrega ao modelo como imagem.

| | |
|---|---|
| O que mostra | O mesmo que o SVG: formas, textos, imagens e ícones, na ordem do desenho |
| Fonte do texto | Go Regular e Go Mono, que vão dentro do binário. Não são as fontes do editor: uma linha mais larga que a caixa medida no editor é reduzida, até a metade, para caber |
| `width` | A largura máxima em pixels, de 64 a 2400. Padrão: 1600 na REST, 1200 no MCP. Menor custa menos para o modelo olhar |
| Tamanho | Um desenho pequeno é ampliado até 2 vezes. A imagem nunca passa de 4 milhões de pixels |
| Tempo | 15 segundos por imagem, uma de cada vez; sem vaga em 5 segundos, `503` com `Retry-After` |
| Desenho pesado demais | `422`, dizendo para pedir uma largura menor ou o SVG |
| Desenho vazio | `422`: não há imagem. O SVG de um desenho vazio continua saindo |
| Imagem que o servidor não lê | Fica de fora, como uma que falta: AVIF, ICO e arquivo corrompido. Um SVG embutido passa pela mesma limpeza de um ícone enviado |

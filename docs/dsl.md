# Linguagem de diagrama

No painel **Código do diagrama** (botão `<>` do editor, ou "Colar código" em "Novo desenho") o
diagrama é escrito e o layout é automático. "Aplicar" (ou Ctrl+Enter) desenha.

**O que "Aplicar" mantém e o que refaz.** No nó, grupo ou ligação que continua no desenho, fica o que foi posto à mão e o código não
diz: link, cadeado, opacidade, cor, preenchimento, espessura e acabamento do traço, ponta da seta, letra e grupo feito no editor. Se o
código novo muda aquele campo (outro papel ou outro `estilo`, por exemplo), vale o código. O resto é refeito pelo código: posição,
tamanho, forma, textos e traçado das setas. O item que estava num slide sai dele. O nó se reconhece pelo id, a ligação pelas pontas e
o grupo pelo que tem dentro. Vale também para a direção, a vista, o código colado no painel e o que a IA entrega pela janela. Se o
estilo do time mudou a paleta ou o modo da cor depois que o desenho foi feito (ou ele veio da API ou do MCP num time com cores
próprias), "Aplicar" repinta: quando nenhum nó nem grupo tem mais a cor que o código desenharia e papéis diferentes continuam com cores diferentes (tudo pintado de uma cor só é da mão), o que as peças iguais mostram é do
estilo antigo, e só o que destoa delas é da mão. Os limites dessa conta: sem iguais para comparar (um nó só de um papel), o que foi
pintado à mão antes da troca se perde, e o mesmo acontece se todos os nós e grupos foram pintados à mão, cada papel de uma cor; num desenho de um papel só, a cor
da tela conta como da mão; se o time trocou a cor de só alguns papéis, a antiga fica até escolher o estilo no painel. A
paleta escolhida no painel fica no desenho, não no código, e "Aplicar" a mantém. A exceção é o Alto contraste, que não usa a
chave `cor`: se o código novo diz outra `cor`, vale o código, e a paleta sai.
"Desfazer" volta num passo só. A API e o MCP (`update_scene`, `edit_scene`, `apply_diff`) mantêm o mesmo, com a diferença de que o que
não é da mão sai sem o estilo do time, como sempre: veja [`api.md`](api.md#o-que-foi-posto-à-mão-no-diagrama).

```
// comentário
estilo direcao: direita

navegador "Navegador" [icone: globo, papel: externo]

grupo "servidor · host" papel: externo {
  nginx [icone: servidor]
  grupo "LXC do app" papel: servico {
    proxy "oauth2-proxy" [icone: escudo, papel: seguranca]
    app "oute-draw" [icone: cubo]
  }
}

navegador > nginx : HTTPS
nginx > proxy > app
app --> navegador : WebSocket
```

## Regras

Uma instrução por linha (ou separadas por `;`). Erros dizem a linha e a coluna.

| O quê | Como |
|---|---|
| Nó | `id "Rótulo" [icone: nome, forma: nome, legenda: "texto", papel: nome]`. Sem rótulo vale o id; sem ícone nem forma o nó é uma caixa; a legenda fica embaixo do nome |
| Grupo | `grupo "Nome" papel: nome { … }`; grupos aninham (até 8 níveis) |
| Conexão | `a > b : rótulo`; `-->` é assíncrona (tracejada); `a > b > c` encadeia. Os dois lados são nós declarados |
| Rótulo da conexão | Vai até o fim da linha; com aspas pode ter ` //` |
| Estilo | `estilo chave: valor, …` ou `estilo { … }` |
| Comentário | `//` |

Tetos: 20.000 caracteres, 300 nós, 600 conexões.

### Título, notas e destaques

```
titulo: Arquitetura do site
destaque "Servidor": atrás do login
destaque web, api
nota db: É aqui o gargalo: uma escrita por vez.
nota "Servidor": Tudo na mesma máquina.
nota: Revisado em dezembro.
```

| O quê | Como |
|---|---|
| Título | `titulo: texto`. Um por diagrama, em cima de tudo |
| Nota | `nota id: texto`, `nota "Nome do grupo": texto` ou, sem alvo, `nota: texto` (embaixo do diagrama). Uma linha pontilhada a liga ao alvo |
| Destaque | `destaque id, id, "Nome do grupo": rótulo`. Moldura tracejada em volta de todos. O rótulo é opcional; um grupo sozinho leva os dois-pontos mesmo sem rótulo |

- Entram **depois** do layout: pôr, mudar ou tirar uma anotação não move nenhum nó, grupo ou conexão.
- A nota procura lugar perto do alvo sem cobrir nó, nome nem outra nota; sem lugar, vai para baixo do diagrama. Movida à mão, volta ao
  lugar calculado no próximo "Aplicar".
- O layout é automático: um destaque de nós distantes cerca também o que há entre eles, e um aviso diz quais (na API e no MCP, em `warnings`).
- Renomear o texto no desenho muda o código; apagar o nó ou o grupo tira a nota dele. Com dois grupos do mesmo nome, vale o primeiro.
- Os dois-pontos (ou o alvo) é que fazem a anotação: um nó chamado `nota`, `titulo` ou `destaque`, como `nota "Nota fiscal"`, continua sendo um nó.
- As cores não mudam com `estilo`. Tetos: 30 notas de 500 caracteres, 30 destaques com rótulo de 80, título de 120.

### Inglês

`group`, `style`, `icon`, `caption`, `role`, `title`, `note`, `highlight` e os valores em inglês valem do mesmo jeito. Acentos são opcionais
(`servico` ou `serviço`).

### Formas

`forma` (`shape`) escolhe o desenho do nó. É a caixa, a menos que se diga outra:

| `forma` | EN | Desenho | Para quê |
|---|---|---|---|
| `caixa` | `box` | retângulo (o padrão) | passo, componente |
| `decisao` | `decision` | losango | decisão, com uma conexão rotulada por ramo |
| `terminal` | `terminal` | elipse | início e fim |

```
inicio "Pedido recebido" [forma: terminal]
ok "Aprovado?" [forma: decisao]
inicio > ok
ok > seguir : sim
ok > revisar : não
```

- O texto fica dentro da forma e a seta encosta na **borda** dela, não na do retângulo em volta, nos três
  conectores (`cotovelo`, `reto` e `arco`). O layout reserva mais espaço para o losango e para a elipse do que
  para a caixa, porque o texto tem de caber dentro do contorno.
- **Forma e ícone no mesmo nó são recusados**: `Um nó tem forma ou ícone, não os dois: tire um deles.` O ícone já
  é a figura do nó, e a forma desenharia outra por baixo. Escrever `forma: caixa` vale como não escrever.
- Ida e volta: o código guarda a forma no desenho (losango e elipse do canvas), e o desenho a devolve ao código. Quem troca
  a figura de um nó para losango ou elipse no editor muda a linha `forma:` dele no código. Um desenho feito antes de
  existir `forma` só tem caixas e não muda ao abrir nem ao aplicar o código de novo.
- Exportação: o SVG do servidor, o draw.io (`rhombus`, `ellipse`) e o Visio mostram a forma.

### Papéis

`externo` · `servico` · `seguranca` · `dados` · `mensageria` · `destaque` · `pessoa` · `ia`
(`external`, `service`, `security`, `data`, `messaging`, `highlight`, `person`, `ai`). `pessoa` e `ia` dizem quem faz
o passo (uma pessoa ou um agente); uma paleta de time salva só com os seis primeiros continua válida e ganha a cor
padrão nos dois novos. Sem papel, o nó usa o do
grupo; sem nenhum, `externo`.

### Ícones

| PT | EN | PT | EN |
|---|---|---|---|
| globo | globe | mesclagem | merge |
| servidor | server | commit | commit |
| escudo | shield | revisao | review |
| cubo | box | lancamento | release |
| banco | database | pacote | package |
| usuario | user | alerta | alert |
| usuarios | users | metrica | metric |
| nuvem | cloud | tendencia | trend |
| fila | queue | prazo | deadline |
| chave | key | calendario | calendar |
| cadeado | lock | custo | cost |
| email | mail | aprovacao | approval |
| arquivo | file | bloqueio | blocker |
| pasta | folder | robo | robot |
| rede | network | documento | document |
| celular | phone | objetivo | goal |
| computador | monitor | ideia | idea |
| codigo | code | busca | search |
| terminal | terminal | link | link |
| relogio | clock | bandeira | flag |
| engrenagem | gear | conversa | chat |
| ia | ai | notificacao | notification |
| funcao | function | espera | waiting |
| disco | disk | checklist | checklist |
| conteiner | container | ferramenta | tool |
| bug | bug | ciclo | cycle |
| teste | test | estrela | star |
| ramo | branch |  |  |

Os de processo (`bug`, `teste`, `ramo`, `lancamento`, `alerta`, `prazo`, `aprovacao`, `robo`,
`documento`, `objetivo`, `ideia` e os outros da tabela) vêm do Lucide, como os primeiros, e saem no
PNG e no SVG do servidor. Escolha o nome em português ou em inglês; `bug`, `commit`, `link` e
`checklist` são iguais nas duas línguas. Em português, o ícone de alvo chama `objetivo` e não
`meta`: `meta` é a marca Meta, e código salvo com ela continua achando a marca.

**Precedência.** O nome genérico vale antes de marca, de ícone de nuvem e de ícone do time. Um ícone
do time com o nome de um genérico (por exemplo `release`, `link`, `tool`, `star`, `flag`, `robot`,
`goal`, `bug`) deixa de ser achado por esse nome em código salvo: o nome passa a ser o do Lucide.
Para escolher o do time, use `time-nome` (`team-`), como já vale para marca e nuvem.

**Peças isométricas.** O kit de arquitetura tem oito peças, escolhidas por `icone: peca-<nome>` (em inglês,
`icon: piece-<name>`): `peca-servidor`, `peca-rack`, `peca-portao`, `peca-fila`, `peca-silo`, `peca-nuvem`,
`peca-tela` e `peca-escudo` (`piece-server`, `piece-rack`, `piece-gate`, `piece-queue`, `piece-silo`,
`piece-cloud`, `piece-screen`, `piece-shield`). Cada peça é uma imagem só, de três tons e contorno: o papel do nó
e a chave `cor` do estilo escolhem os tons, e trocar um deles repinta a peça. No nó, a peça ocupa o quadrado
inteiro, que fica sem cor. Na Biblioteca elas formam o grupo "Peças isométricas: Arquitetura" e entram no desenho
como um elemento só, sem nome nem legenda. Os desenhos são nossos (caminhos em `web/src/dsl/pieces/`).

**Marcas.** Além dos genéricos da tabela, `icone` aceita o nome ou o slug de uma marca de
tecnologia do [Simple Icons](https://simpleicons.org): `docker`, `PostgreSQL`, `"Google Cloud"`.
Quando o mesmo nome é genérico e marca, vale o genérico; `marca-nome` (`brand-`) escolhe a marca.

**Ícones de nuvem.** `icone` aceita também os ícones oficiais de arquitetura da AWS, do Azure e do
Google Cloud, com o fornecedor no nome: `aws-lambda`, `azure-function-apps`, `gcp-bigquery`. O
nome sem prefixo também vale quando o título é único (`"Google Cloud BigQuery"`). A ordem é
genérico, marca, nuvem, time: quando o nome também é de uma marca (`"Google Cloud Storage"`),
`nuvem-nome` (`cloud-`) escolhe o de nuvem; o slug com o fornecedor (`gcp-cloud-storage`) já o
escolhe. O ícone aparece como o fornecedor o desenhou: o Draw não o recolore, corta, gira nem
distorce, e a cor do papel e o modo de cor do quadro não o mudam (no modo `forte` o quadrado fica
no suave, como no ícone do time). Os arquivos não estão no repositório: o build os baixa dos
pacotes oficiais e confere o SHA-256 de cada um. Origem, versão e termos: [`NOTICE`](https://github.com/renatobardi/oute-draw/blob/main/NOTICE).

**Ícones do time.** `icone` aceita também o nome ou o slug de um ícone enviado em Biblioteca →
"Enviar SVG" (editor ou admin). Quando o nome é genérico, de marca ou de nuvem, `time-nome` (`team-`) escolhe o
do time. O slug vem do nome do arquivo: `Gateway Interno.svg` vira `gateway-interno`. Excluir o
ícone não mexe nos desenhos que o usam, mas reaplicar o código deles passa a dar "Ícone
desconhecido".

O SVG enviado não é guardado nem servido. O servidor o reescreve por uma lista de elementos e
atributos permitidos, pinta o resultado num processo à parte (5 s e 192 MB) e guarda só o PNG de
128 × 128. É recusado o arquivo com mais de 64 KB, com texto, recorte (`clipPath`), máscara ou
padrão (`pattern`), ou que não termine de pintar dentro dos limites. Outros efeitos (filtros, por
exemplo) ficam fora da figura.

### Chaves de `estilo`

| Chave | Valores (o primeiro é o padrão, fora `direcao`) | Efeito |
|---|---|---|
| `direcao` / `direction` | `direita`, `baixo`, `esquerda`, `cima` | Direção do layout |
| `vista` / `view` | `plana`, `isometrica` | Projeção do desenho: ver [Vista isométrica](#vista-isometrica) |
| `cor` | `pastel`, `forte`, `contorno` | Como quadrados, ícones e grupos são pintados |
| `acabamento` | `limpo`, `esboco` | Traço reto ou à mão |
| `tipo` | `inter`, `mono`, `manuscrita` | Fonte do nome dos nós (a manuscrita ganha 4 px) |
| `conector` | `cotovelo`, `reto`, `arco` | Desenho das linhas; no `reto`, a que passaria por cima de um nó ou do nome dele continua em cotovelo. Seta feita à mão mantém o traçado |
| `texto` | `p`, `m`, `g` | Nome do nó em 13, 15 ou 17 px |

Fora `direcao` e `vista` (as duas são de layout), as chaves só repintam: nós e grupos ficam onde estão. As mesmas escolhas estão no
painel **Estilo do diagrama**, que aparece sem nada selecionado; trocar ali atualiza o código.

O layout reserva a largura do maior nome (qualquer tipo e tamanho), então trocar o texto não faz um
nome alcançar o vizinho. Desenho aplicado antes disso ganha o espaço no próximo "Aplicar".

## Vista isométrica

`estilo vista: isometrica` (EN `style view: isometric`) desenha o mesmo diagrama em projeção isométrica. O conteúdo e o estilo não
mudam: só a projeção. `vista: plana` é a de sempre e, escrita, vale como não escrita (o código canônico não a guarda).

```
estilo vista: isometrica
grupo "Nuvem" papel: servico {
  gw "Gateway" [icone: servidor, legenda: "HTTP 3000"]
  db "Postgres" [icone: banco, legenda: "SQL", papel: dados]
}
site "Site" [papel: externo]
site > gw > db
```

| No plano | Na vista isométrica |
|---|---|
| Nó | Bloco: losango em cima (com o nome, e o ícone acima dele) e duas laterais. A legenda fica na lateral esquerda, inclinada como a aresta |
| Nó com o ícone `banco` | Cilindro: elipse em cima e corpo (só o ícone `banco`; um ícone de marca de banco, como PostgreSQL, sai como bloco comum) |
| `forma: decisao` e `forma: terminal` | Um bloco comum: a figura da forma não existe na projeção, mas a linha `forma:` fica no código e volta ao plano |
| Grupo | Piso: o retângulo do layout, girado, com a etiqueta sobre o canto de cima |
| Papel `externo` | Traço tracejado, no bloco inteiro |
| Conexão | Linha à altura do topo dos blocos, presa ao topo; o `conector` não a refaz |

- **Layout.** O layout automático é o do plano (`direcao` vale): cada nó reserva uma pegada **quadrada**, o lado cresce com o nome (no mínimo
  84 px) e o resultado é projetado com `X = (x − y) · 0,866` e `Y = (x + y) · 0,5 − z`. Os blocos são pintados por `x + y`
  crescente, os de trás primeiro.
- **Cor.** As laterais são dois tons mais escuros do preenchimento do papel (22% a esquerda e 11% a direita; 14% o corpo do cilindro), então
  seguem a paleta do time, o modo de cor e o Alto contraste.
- **Aviso.** Acima de 15 blocos o desenho sai, e `warnings` (API, MCP e o painel de código) diz que a vista fica pesada e difícil de ler.
- **Sequência, raia, tabela e grade.** `sequencia`, `raia`, `tabela` e `grade` recusam a vista isométrica, com a linha e a coluna do valor.
- **Mover um bloco** leva as peças (laterais, topo, ícone, nome e legenda são um grupo do canvas), o texto e as setas presas ao topo.
  Depois de arrastar, colar, duplicar e desfazer, o editor reordena a pintura por `x + y` (o canvas não o faz sozinho).
- **Peça solta.** A edição de uma lateral ou do topo é livre; "Aplicar" refaz o bloco. Apagar uma peça não muda o código: o bloco volta no
  próximo "Aplicar". Apagar um bloco deixa as setas dele como o editor deixa hoje (soltas, e o próximo "Aplicar" as tira do código).
- **Voltar para plano** (`vista: plana`, ou o painel **Estilo do diagrama** → **Vista**, ou o campo **Vista** do painel de código) devolve o desenho
  que o código gera em plano. Posição mexida à mão segue a regra de "Aplicar": o layout é refeito.
- **Painel.** **Vista** no painel **Estilo do diagrama** e no painel de código troca a chave, refaz o layout e vale um passo do
  histórico (um Ctrl+Z desfaz).
- **Fica para depois.** A seta que chega por trás de um bloco, com o recuo (#448), e os formatos de exportação (#449): o SVG do servidor,
  o draw.io e o Visio já desenham losango e polígono fechado, mas a conferência não foi feita aqui.

## Escrito pela IA

No editor, **Gerar diagrama** → "Texto para diagrama" faz a IA escrever o código desta página, que entra
pelo painel de código, como o código colado. O Mermaid colado à mão continua entrando direto, sem IA.

- **Foto, print ou PDF.** Com `DRAW_AI_VISION_MODEL` configurado, a mesma aba aceita um anexo (PNG, JPEG ou WebP até
  5 MiB; PDF até 10 MiB e 10 páginas). O texto vira uma dica opcional, e o arquivo não é guardado.
- **Tipo.** A IA escolhe o tipo pelo conteúdo e o diz na primeira linha, `// tipo: <tipo>`: `arquitetura`,
  `fluxo`, `sequencia` (o [modo de sequência](#diagrama-de-sequencia)), `estados`, `implantacao`, `arvore` ou `dependencias`. A tabela "se você está
  mostrando… use…" é a de [`third_party/diagram-design/SKILL.md`](https://github.com/renatobardi/oute-draw/blob/main/third_party/diagram-design/SKILL.md),
  reduzida ao que a linguagem desenha (nós, grupos e conexões).
- **Orçamento.** Um **quadro** é um grupo do nível de cima com tudo o que há dentro dele; os nós fora de
  grupo formam outro quadro. Cada quadro tem até **9 nós e 12 conexões**; a conexão entre dois quadros conta
  nos dois. Com mais que isso, a IA faz um grupo "Visão geral" e um grupo por detalhe, no mesmo código. A sequência, a [raia](#raia), a [tabela](#tabela) e a [grade](#grade) têm o orçamento delas.
- **Conferência.** O servidor lê o que a IA devolveu com o mesmo leitor da linguagem (sem desenhar), confere o
  tipo e o orçamento, e, se algo falha, pede **uma** nova tentativa com o código recusado e a lista de erros. Se
  a segunda também falha, o diálogo mostra o erro (422, `invalid_diagram`, com até 5 achados) e nada entra no
  desenho. Cada chamada à IA é cobrada.

### Editar o desenho aberto com a IA

No mesmo diálogo, a aba **Editar o desenho** pede uma mudança no diagrama que já está aberto ("agrupe os
serviços", "adicione um cache entre a API e o banco"). Rota: `POST /api/ai/edit-diagram` (`dsl`, `prompt`).

- **O que a IA recebe.** O código do diagrama (o do painel Código) e a lista dos ids que ela pode citar: nós,
  grupos (`g1`, `g2`…, na ordem do código) e ligações. Elementos feitos à mão, fora do código, não vão e não mudam.
- **O que ela devolve.** Não o código inteiro: **operações**, em JSON, na ordem em que valem.

  | Operação | Campos |
  |---|---|
  | `add_node` | `id` (novo), `label`, `icon`, `shape`, `caption`, `role`, `group` |
  | `update_node` | `id`, e só o que muda: `label`, `icon`, `shape`, `caption`, `role`, `group` (`null` limpa ou tira do grupo) |
  | `remove_node` | `id` (as ligações do nó saem com ele) |
  | `add_edge` | `from`, `to`, `async`, `label`, `index` (posição, a partir de 1; sem ele, no fim) |
  | `update_edge` | `from`, `to`, e `async` e/ou `label` (`null` limpa o rótulo); `index` diz qual, havendo mais de uma igual |
  | `remove_edge` | `from`, `to`; `index` diz qual, havendo mais de uma igual |
  | `add_group` | `id` (novo), `name`, `role`, `parent` |
  | `update_group` | `id`, e `name`, `role`, `parent` (`null` limpa o papel ou tira do grupo de cima) |
  | `remove_group` | `id` (o que havia dentro sobe um nível) |

- **O que o servidor confere**, com o mesmo código da linguagem (`web/src/dsl/ops.ts`): operação desconhecida,
  campo que a operação não tem, valor de tipo errado, nó com `shape` e `icon` ao mesmo tempo (para dar forma a um nó com ícone, mande `"icon": null` na mesma operação), id de nó ou grupo que não existe, id novo que já existe,
  ligação que não existe (ou que existe duas vezes e a operação não diz qual, o que `index` resolve), grupo dentro de si mesmo, mais
  de 50 operações e quadro que passa do orçamento por causa da edição. Qualquer uma recusa **todas**: nada é
  aplicado pela metade. A recusa volta à IA **uma vez**, com o que estava errado; na segunda, o diálogo diz
  que o desenho não mudou (422, `invalid_edit`, até 5 achados). Cada chamada à IA é cobrada.
- **Prévia.** O que volta é o código novo e a prévia (o que **entra**, o que **muda**, o que **sai**). O desenho
  não muda até **Aplicar**; **Descartar** volta ao pedido. Se o desenho mudou enquanto a IA respondia, a prévia
  é descartada e nada é aplicado.
- **Aplicar** entra pelo painel de código, numa única troca do diagrama: é **um passo** do histórico (um
  Ctrl+Z desfaz) e chega a quem está junto no desenho como qualquer outra mudança.
- **O agente externo** (MCP `edit_scene`, REST `POST /api/v1/scenes/{id}/code/ops`; [API](api.md)) usa as mesmas nove
  operações e o mesmo código, sem IA e **sem o orçamento de 9 nós e 12 conexões**: valem os limites da linguagem.
- **O que não é citado fica como está:** mesmo id, rótulo, ícone, legenda, papel, grupo e ligações. Como em todo
  "Aplicar", o layout é refeito e as posições podem mudar. O código volta na forma canônica, e os comentários
  dele se perdem. Os ids dos **grupos** (`g1`…) seguem a ordem do código: acrescentar ou remover um grupo
  renumera os que vêm depois, sem mudar nome, papel nem o que há dentro deles.

### Conversar com o Draw

**Conversar com o Draw** (botão no cabeçalho e item do menu) abre um painel ao lado do desenho, que continua à vista: uma fala de cada vez,
e o diagrama muda na hora, sem prévia. Rota: `POST /api/scenes/{id}/chat` (`message`, `dsl`, `selection`, `turns`), só para
quem edita o workspace. Quem só lê recebe 403, e o link compartilhado não tem a rota.

- **O que a IA recebe.** O código do diagrama, os ids, o que está selecionado ("este", "esses dois") e as últimas 12 falas,
  cada uma até 400 caracteres e 4 KiB no total. O pedido inteiro tem teto de 64 KiB; as falas saem primeiro, e o diagrama que sozinho passa dele é recusado
  antes de a IA ser chamada (413, `ai_input_too_large`). O que foi feito à mão e os comentários não vão.
- **O que ela devolve.** Uma frase e as mesmas operações da edição, conferidas do mesmo jeito. Pergunta sobre o desenho volta só com a
  frase. No desenho sem diagrama, a fala segue o caminho do "Texto para diagrama". A raia, a tabela e a grade são recusadas com a mesma frase da edição, sem gastar crédito.
- **Aplicar.** É um passo do histórico por fala. Os nós deslizam até o lugar novo, e o que entrou fica destacado só na tela de quem conversa.
  As operações são aplicadas ao desenho **de agora**: se alguém mudou outra coisa enquanto a IA respondia, ficam as duas mudanças; se
  mudou a mesma coisa, nada é aplicado e a fala volta ao campo.
- **O que foi posto à mão num nó, grupo ou ligação** do diagrama (link, cadeado, opacidade, cor, preenchimento, espessura, letra) não está no código e fica como está, menos no
  campo que a fala mudou: trocar o papel troca a cor. Posição e tamanho seguem o layout, e o item que estava num slide sai dele, como em todo "Aplicar".
- **"Desfaz"**, escrito ou no botão, volta a última mudança **da conversa**, sem passar pela IA. O que outra pessoa fez depois fica.
- **Rótulo não é ordem.** O que está escrito no desenho vai para a IA marcado como dado. E o que a resposta tira ou muda no que já existe só entra direto
  quando a fala **inteira** é uma destas formas, sem sobrar palavra, e o efeito no desenho é só o que ela diz. Fora disso, o painel lista tudo o que a
  resposta faz, com o valor de antes e o novo, e espera um clique.

  | Forma | Exemplo |
  |---|---|
  | tirar itens | "tira o Pix, o Cartão e a API" |
  | tirar tudo, com ou sem exceção | "apaga tudo menos a API" |
  | tirar uma ligação | "tira a ligação entre a API e o banco" |
  | renomear | "renomeia o Pix para Boleto", "muda o nome do Pix para Boleto", "o Pix agora se chama Boleto", "chama o Pix de Boleto" |
  | mudar a legenda ou o rótulo | "muda a legenda da API para Go", "muda a legenda da ligação entre a API e o banco para consulta" |
  | tracejar uma ligação | "deixa a ligação entre a API e o banco tracejada" (ou "assíncrona") |
  | trocar o papel | "o Pix é externo", "muda a cor de tudo para externo" |
  | agrupar e desagrupar | "agrupa a API e o banco em Backend", "põe a API no grupo Backend", "desfaz o grupo Backend" |
  | pôr algo novo entre dois nós (libera só a ligação entre eles) | "põe um Redis entre a API e o banco" |

  Item é o nome inteiro, o id do nó ou "este", para o que está selecionado. "Por favor", "pode" e "agora" nas pontas não contam. Nome que dois itens têm e ligação repetida perguntam.
  O que só acrescenta entra direto, menos numa pergunta; aparece na lista do que mudou e volta com "Desfazer".
- **Não é guardada.** As falas vivem na aba enquanto o desenho está aberto: nem o banco, nem o log, nem quem está junto as recebe.

## Diagrama de sequência

`sequencia` (EN `sequence`), sozinha na linha e antes de qualquer nó, liga o modo de sequência: os nós são os
**participantes**, em colunas na ordem do código, e cada conexão é uma **mensagem**, uma por linha, de cima para baixo, na
ordem do código.

```
sequencia
pessoa "Pessoa" [icone: usuario]
api "API" [icone: servidor]
pessoa > api : POST /pedido
api > api : valida
api --> pessoa : 201
```

| O quê | Como |
|---|---|
| Participante | Um nó, como sempre: `id "Rótulo" [icone: …, legenda: "…", papel: …]` |
| Mensagem | `a > b : texto`; `-->` é a resposta (tracejada); `a > a : texto` é a autochamada, um laço ao lado da linha de vida |
| Ordem | A das linhas. Duas mensagens iguais entre os mesmos participantes são duas mensagens |

- **Layout próprio** (sem o motor de camadas): participantes no topo, uma linha de vida tracejada por participante e uma
  mensagem por linha. O rótulo fica em cima da linha da mensagem, e a distância entre as colunas cresce para o maior rótulo
  (o da autochamada cabe ao lado do laço, antes da coluna seguinte). `estilo direcao` não vale na sequência; `cor`,
  `acabamento`, `tipo` e `texto` valem. O `conector` não muda a sequência: a mensagem não é refeita, é sempre uma reta (e o laço da autochamada).
- **Sem grupos, título, nota nem destaque**, e uma mensagem por linha (`a > b > c` é erro). Cada um diz a linha e a coluna.
  Tetos: os da linguagem (300 participantes, 600 mensagens, 20.000 caracteres).
- **`sequencia` só liga o modo** quando está sozinha na linha, antes de qualquer nó, grupo ou conexão. Em qualquer outro
  lugar, ou com mais coisa na linha, é um nó chamado `sequencia`, como sempre foi. Um desenho feito antes, cujo primeiro nó era
  um `sequencia` sozinho na linha, passa a ser lido como sequência: escreva `sequencia "sequencia"` para mantê-lo nó.
- **Desenho e código, nos dois sentidos.** Renomear um participante ou uma mensagem no desenho muda o código; tracejar ou
  continuar uma mensagem também. A ordem vale pela altura: arrastar uma mensagem para outra altura troca a ordem no código;
  na mesma altura vale a ordem em que foi escrita. Apagar um participante tira as mensagens dele no próximo "Aplicar".
  Mover participante ou linha de vida não muda o código, e "Aplicar" refaz o layout. No canvas, o participante arrastado (ou
  empurrado pelas setas do teclado) leva a linha de vida e as pontas das mensagens dele, com os nomes; só a largura
  acompanha, porque a altura de uma mensagem é a ordem dela. A linha de vida movida sozinha não leva nada.
- **Edição por operações** (`edit_scene`, edição com IA): as mensagens são as ligações, e a posição de uma é a ordem
  dela. `add_edge` com `index` põe a mensagem nessa posição, e `update_edge` e `remove_edge` com `index` dizem qual, entre
  mensagens iguais. A sequência não tem grupos: `add_group` é recusada.
- **IA.** O tipo `sequencia` usa este modo (a primeira linha de código é `sequencia`, depois da linha `// tipo:`), com
  orçamento próprio: até **7 participantes e 20 mensagens**, num quadro só, em vez dos 9 nós e 12 conexões. O tipo e o modo
  andam juntos: um sem o outro volta à IA como erro.
- **Entrada.** `sequenceDiagram` do Mermaid e a sequência do PlantUML entram convertidos para este modo, no básico; o que não
  é lido é avisado ([Outros formatos](formatos.md#importar)).
- **Modelo.** "Sequência", em "Novo desenho", é feito por este código.
- **Exportação.** O SVG do servidor leva as linhas de vida, as mensagens (a resposta tracejada) e os rótulos; o draw.io e o
  Visio saem como linhas tracejadas e setas com ponta (conferido pelo XML, não aberto nos aplicativos).

## Raia

`raia` (EN `swimlane`), sozinha na linha e antes de qualquer nó ou grupo, liga o modo de raia: um processo entre áreas, com
uma **faixa** por responsável e os **passos** em colunas, na ordem das conexões.

```
raia
estilo direcao: direita
titulo: Pedido até a entrega

grupo "Cliente" {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe o produto" [forma: terminal]
}
grupo "Vendas" {
  conferir "Confere o pedido"
  separar "Separa e envia"
}

pedir > conferir > separar > receber
```

| O quê | Como |
|---|---|
| Faixa | `grupo "Área" papel: … { … }`, na ordem do código. Uma faixa sem passo aparece vazia |
| Passo | Um nó dentro da faixa, como sempre: rótulo, `icone`, `forma`, `legenda` e `papel` |
| Coluna do passo | Vem das conexões: uma depois do mais à frente dos que chegam a ele. Sem conexão que chegue, a primeira |
| Seta | `a > b : rótulo`, entre passos da mesma faixa ou de faixas diferentes |

- **Conexão de volta.** A conexão que fecharia um ciclo, lida na ordem do código, é desenhada mas não empurra o passo.
- **Mesma faixa e mesma coluna.** Os passos se empilham na faixa. Um passo continua na linha de quem chega a ele, quando ela está
  livre; os outros seguem a ordem do código.
- **`estilo direcao`** escolhe a orientação: `direita` (o padrão) e `esquerda` põem as faixas deitadas, uma embaixo da outra; `baixo` e
  `cima` as põem em pé, lado a lado. O nome da faixa fica à esquerda, ou no alto. `cor`, `acabamento`, `tipo`, `texto` e `conector` valem.
- **Layout próprio** (sem o motor de camadas). As setas andam nos corredores entre os passos e nenhuma passa sobre um passo, com qualquer
  `conector`. O rótulo tem lugar reservado ao lado da linha.
- **Erros**, com a linha e a coluna: grupo dentro de grupo, nó fora de faixa e `vista: isometrica`. `titulo`, `nota` e `destaque` valem como nos
  outros diagramas. Tetos: os da linguagem.
- **`raia` só liga o modo** quando está sozinha na linha, antes de qualquer nó, grupo, conexão ou anotação. Em qualquer outro lugar, ou com mais coisa
  na linha, é um nó chamado `raia`. Um desenho feito antes, cujo primeiro nó era um `raia` (ou `swimlane`) sozinho na linha, passa a ser lido
  como raia: escreva `raia "raia"` para mantê-lo nó.
- **Desenho e código, nos dois sentidos.** Renomear passo, faixa ou seta, tracejar uma seta, trocar o papel e ligar dois passos à mão mudam o
  código. Arrastar um passo para outra faixa ou coluna **não** muda: "Aplicar" o devolve ao lugar calculado. Apagar uma faixa tira do código os
  passos dela; apagada a última, o que sobra se lê como diagrama comum.
- **Orçamento** (o dos modelos): até **12 passos e 16 conexões**, num quadro só.
- **IA e agentes.** A raia entra como código: colada no painel, ou por `create_scene`, `update_scene` e `apply_diff`. A IA não a escreve nem a edita, e
  `edit_scene` e a revisão a recusam, com mensagem e sem gastar crédito.

## Tabela

`tabela` (EN `table`), sozinha na linha e antes de qualquer nó ou conexão, liga o modo de tabela. Um código tem **entidades com
relações** ou é uma **tabela simples**, nunca os dois.

```
tabela
titulo: Modelo de dados
usuario "Usuário" { id: uuid chave; nome: texto }
desenho "Desenho" [papel: servico] {
  id: uuid chave
  titulo: "texto (120)"
  dono: uuid ref
}
usuario 1 > * desenho : cria
```

- **Entidade:** `id "Nome" { campos }`, com os campos separados por `;` ou um por linha. Sem campos também vale. Só aceita o atributo `papel`.
- **Campo:** `nome: tipo`, e depois `chave` (EN `key`, aparece como PK), `ref` (FK) ou os dois. O tipo é uma palavra ou um texto entre aspas, e
  pode faltar.
- **Relação:** `a <ponta> > <ponta> b : rótulo`. A ponta diz quantos, do lado dela, e pode faltar; `-->` sai tracejada. A relação liga
  entidades, não campos.

| Ponta | Quantos | No desenho |
|---|---|---|
| `1` | um | um traço |
| `0..1` | zero ou um | um círculo |
| `1..*` | um ou mais | traço e pé de galinha |
| `0..*` ou `*` | zero ou mais | pé de galinha |

O canvas desta versão não tem o par de círculo e traço, nem o de círculo e pé: por isso `0..1` é só o círculo e `0..*`, só o pé. `*` e `0..*`
desenham igual, e o código guarda o que foi escrito.

- **Layout.** A ordem das entidades vem das relações, como as colunas da raia, e uma coluna comprida se divide. As relações andam nos corredores
  entre as entidades: nenhuma passa sobre uma entidade nem corre por cima de outra. `estilo direcao` vale nas quatro direções. As entidades sem
  relação ficam no fim.

A **tabela simples** serve para RACI e matrizes:

```
tabela
colunas: "Atividade", "Ana", "Bruno"
linha: "Especificar", R, A
linha: "Construir", "", R
```

- **`colunas:`** (EN `columns:`) vem uma vez, antes das linhas; a primeira coluna é a dos nomes das linhas. **`linha:`** (EN `row:`) traz uma célula
  por coluna: uma palavra, um texto entre aspas, ou `""` para a vazia. Não há setas, e `estilo direcao` não muda nada.
- **Erros**, com a linha e a coluna: grupo, mistura dos dois tipos, número de células diferente do de colunas, seta na tabela simples, relação para
  uma entidade que não existe e `vista: isometrica`. `titulo` e `nota` valem nas duas; `destaque` e nota com alvo, só nas entidades.
- **Tetos:** os da linguagem (300 entidades, 600 relações), e **1.000 campos** somando todas as entidades, ou 1.000 células.
- **`tabela` só liga o modo** quando está sozinha na linha, antes de tudo. Um desenho feito antes, cujo primeiro nó era um `tabela` (ou `table`)
  sozinho na linha, passa a ser lido como tabela: escreva `tabela "tabela"` para mantê-lo nó. `colunas`, `linha`, `chave` e `ref` só têm sentido
  dentro do modo.
- **Desenho e código, nos dois sentidos.** Mudam o código: renomear a entidade; editar o texto de um campo (texto que não se lê como campo deixa o
  código como estava) ou de uma célula; apagar um campo ou a marca PK/FK; trocar a ponta de uma relação em **Ponta no começo** e **Ponta no fim**;
  ligar duas entidades à mão; apagar uma entidade. Mover e redimensionar não mudam. Uma célula vazia se preenche no código.
- **Colar entre modos.** Entidade colada num diagrama comum, ou nó comum colado numa tabela, fica no desenho e fora do código.
- **Orçamento** (o dos modelos): até **8 entidades e 12 relações**, ou 12 linhas na tabela simples.
- **IA e agentes.** Como na raia: entra como código, e a IA, `edit_scene` e a revisão a recusam, com mensagem e sem gastar crédito.
- **Exportação.** No SVG e no PNG as pontas são as do canvas. No draw.io saem como `ERone`, `ERmany`, `ERoneToMany` e `oval` vazio; no Visio, como
  as pontas 24, 27, 28 e 20 (conferido pelo XML, não aberto nos aplicativos).

## Grade

`grade` (EN `grid`), sozinha na linha e antes de qualquer nó, liga o modo de grade: **cartões** em colunas e linhas, para story map,
matriz de dois eixos, quadro e cronograma.

```
grade
titulo: Priorização
colunas: "Pouco esforço", "Muito esforço"
linhas: "Alto impacto", "Baixo impacto"
eixos: "Esforço", "Impacto"
p1 "Atalhos de teclado" [coluna: "Pouco esforço", linha: "Alto impacto", papel: destaque]
p2 "Modo escuro" [coluna: "Pouco esforço", linha: "Alto impacto", icone: ideia]
p3 "Novo ícone" [coluna: "Pouco esforço", linha: "Baixo impacto", largura: 2]
```

| O quê | Como |
|---|---|
| Colunas | `colunas:` (EN `columns:`), obrigatória, com os nomes separados por vírgula |
| Linhas | `linhas:` (EN `rows:`), opcional. Sem ela, a grade tem uma linha só, sem nome |
| Sem nome | `colunas: 4` e `linhas: 2` criam colunas e linhas sem cabeçalho, citadas pelo número: `[coluna: 1]`. Um nome só de números vai entre aspas |
| Eixos | `eixos:` (EN `axes:`), opcional: o horizontal, embaixo, e, se houver, o vertical, à esquerda e girado |
| Cartão | Um nó com `coluna` (EN `column`), `linha` (EN `row`, quando há `linhas:`) e, se for o caso, `largura` (EN `span`): quantas colunas ele ocupa, para a direita. Aceita também `icone`, `forma`, `legenda` e `papel` |

- **Vários cartões na mesma célula** empilham na ordem do código, até **20**. O cartão largo fica abaixo do que já houver em qualquer coluna dele.
- **Layout.** As colunas têm todas a mesma largura, a do cartão mais largo; cada linha tem a altura da pilha mais alta dela. Nenhum cartão passa
  sobre outro. O ícone fica dentro do cartão. `estilo direcao` e `conector` não mudam nada; `cor`, `acabamento`, `tipo` e `texto` valem.
- **Erros**, com a linha e a coluna: coluna ou linha que não foi declarada ou se repete, cartão sem coluna, cartão que não cabe na largura pedida,
  seta (a célula já diz a relação; para ligar passos, use a [raia](#raia)), grupo e `vista: isometrica`. `titulo`, `nota` e `destaque` valem.
- **Tetos:** 300 cartões, **60 colunas e 60 linhas**.
- **`grade` só liga o modo** quando está sozinha na linha, antes de tudo. Um desenho feito antes, cujo primeiro nó era um `grade` (ou `grid`) sozinho
  na linha, passa a ser lido como grade: escreva `grade "grade"` para mantê-lo nó.
- **Desenho e código, nos dois sentidos.** Mudam o código: renomear um cartão, uma coluna, uma linha ou um eixo (o duplo clique abre o texto), trocar o
  papel, copiar e apagar um cartão. Arrastar um cartão para outra célula **não** muda: "Aplicar" o devolve à célula escrita. Apagar o nome de uma
  coluna, ou trocá-lo pelo de outra, também não. Uma seta feita à mão entre cartões fica no desenho e fora do código. Apagado o quadro, os cartões se
  leem como um diagrama comum.
- **Orçamento** (o dos modelos): até **16 cartões**.
- **IA e agentes.** Como na raia: entra como código, e a IA, `edit_scene` e a revisão a recusam, com mensagem e sem gastar crédito.
- **Exportação.** SVG, PNG, draw.io e Visio levam os cartões, os nomes e os eixos (os dois últimos conferidos pelo XML, não abertos nos aplicativos).

## PlantUML

O mesmo campo aceita PlantUML (`@startuml`) de componentes, classes, casos de uso e implantação, convertido para a
linguagem acima, e de sequência, que vira o [diagrama de sequência](#diagrama-de-sequencia); o que entra e o que não entra
está em [Outros formatos](formatos.md).

## Código e desenho em sincronia

- O código atualiza quando o desenho muda o que ele diz: renomear um nó, um grupo ou uma conexão;
  trocar o papel; tracejar uma conexão; religar uma seta; apagar; copiar um nó; ligar dois nós do
  diagrama com uma seta feita à mão.
- Mover ou redimensionar não muda o código, e "Aplicar" refaz o layout.
- Mover um nó traça de novo as ligações dele, com o conector do estilo: dobras em ângulo reto, pontas na borda e o rótulo ao lado. A
  linha não desvia dos outros nós, como no painel "Estilo do diagrama"; "Aplicar" desvia. Fica como está a ligação com dobra posta à mão.
- Arrastar o quadro de um grupo leva o que o código pôs nele e está dentro dele: nós, grupos, notas, destaques e as setas entre eles. O nó
  que foi arrastado para fora do quadro e o que foi desenhado à mão ficam. Numa raia, a faixa também leva os passos, os nomes e as setas dela; o que ela leva se decide a cada repouso, só pelo lugar de agora (não há dono guardado): entre os quadros daquele código que contêm a peça vale o último que vem antes dela na ordem do desenho e, se nenhum vem antes (peça enviada para trás, quadro trazido para frente), o primeiro que a contém, com ou sem cópia ao lado. Quando mais de um quadro do mesmo código contém a peça (cópias uma por cima da outra), antes da ordem vale o lugar da peça dentro de cada quadro: o certo é aquele em que esse lugar se repete em mais pares irmã-quadro, além do par da própria peça. Irmãs são as peças de mesmo código nas outras cópias, e só contam os pares em que o quadro contém a irmã. O lugar é arredondado a 1 px e a consulta soma as 8 caselas vizinhas: dois lugares a menos de 1 px de diferença contam sempre como o mesmo, e entre 1 e 2 px, às vezes. Sem repetição, ou com empate, vale a ordem. A busca do quadro que contém a peça calcula a área de cada quadro uma vez por conta e, acima de 32 quadros com o mesmo código de grupo, guarda os quadros numa grade por tamanho (o lado é a potência de 2 que comporta o quadro) e olha só as caselas vizinhas do centro da peça, sem mudar a ordem do desenho. A tabela de lugares usa a mesma busca, com chave numérica, e guarda a soma de cada casela com as 8 vizinhas. O limite é de 300 mil pares irmã-quadro (a irmã dentro do quadro), somando todos os códigos de um repouso: o código que passa dele volta à ordem do desenho, e os outros continuam com a distância (por exemplo, 1.000 cópias de um grupo de 1 passo no mesmo lugar dão 1 milhão de pares e ficam na ordem; 10 mil cópias espalhadas dão 10 mil pares e usam a distância). Uma peça mexida dentro do quadro da cópia perde esse sinal, e então vale a ordem. Peça ou quadro filho que nenhum quadro do código dele contém vai com o quadro de um grupo antepassado que o contém, com o que tiver dentro; o mesmo vale para o que está dentro de um quadro filho posto fora do quadro do pai. A faixa não tem grupo filho e não vale como antepassado. Apagar o quadro e desfazer, ou aumentá-lo até uma peça, não deixa nada para trás: no repouso seguinte o quadro leva o que passou a conter. Só a viagem de um quadro que andou e deixou uma peça parada onde estava fica guardada (o dono da peça, um quadro de fora dele na cadeia de donos ou, com cópias uma por cima da outra, o quadro que também a continha e perdeu a peça para a cópia), até 50 mil viagens no total; acima disso saem as mais antigas. Se depois ele faz exatamente a volta (desfazer) e a peça está no mesmo lugar, ela fica onde está. Ao soltar, se ela (ou o que andou junto com ela) passa a cobrir uma faixa que não cobria antes do arrasto, volta à linha ou à coluna que tinha (as faixas são coladas), e só o deslocamento ao longo do processo fica. Cobrir uma faixa que já se cobria em repouso, com o mesmo par nos mesmos lugares, não é sobreposição nova (desfazer até lá não é recusado, nem depois de aplicar o código de novo). Se no lugar onde pousa ainda cobrir uma faixa, de qualquer raia (duas raias lado a lado ou empilhadas), volta ao lugar de antes nos dois eixos, com os passos, os nomes, as setas e os rótulos, inclusive o passo que estava selecionado junto com a faixa; o mesmo vale para a faixa que só andou ao longo do processo. Vale também para as setas do teclado: a faixa leva os passos nos dois sentidos e volta quando passaria por cima da vizinha. Uma raia inteira movida (tudo selecionado, ou a cópia colada) fica onde foi solta, a menos que cubra a faixa de outra raia: então volta inteira. Com Alt, a biblioteca deixa uma cópia do quadro no lugar e leva o original: a cópia fica com os passos, o original não leva nada nesse gesto e volta ao lugar como qualquer faixa (e, no repouso seguinte, é um quadro como os outros: a marca do Alt não dura); a faixa girada leva os passos e volta como as outras. Só vale para quadros de raia: o grupo de um fluxo desenhado junto fica onde foi solto. Um desenho salvo antes da marca de raia (`lane`) usa o documento da cena para saber que há raia; se ele já misturava um fluxo e uma raia colada, "Aplicar" grava a marca. Trocar a ordem das faixas arrastando não vale: a ordem é a do código.
- Enquanto o desenho diz o mesmo que o texto escrito, o texto fica como está. Quando o desenho
  muda, o código é reescrito na forma canônica e **os comentários se perdem**.
- Texto escrito e não aplicado continua no campo ao fechar e reabrir o painel, enquanto o desenho
  estiver aberto; recarregar a página o descarta.
- O que foi feito à mão (formas, textos, setas soltas) não entra no código, e "Aplicar" não o toca. A
  chave `cor` repinta o que, feito à mão, tem papel.
- Há um diagrama por código em cada desenho. O que se cola de um diagrama de outro modo (uma mensagem de sequência numa tabela, uma
  grade em outra, uma conexão numa sequência) fica no desenho e **fora do código**, e "Aplicar" não o apaga nem o mistura com o que já
  estava: o código lê o diagrama que já estava no desenho (o que tem os ids do código), e o colado fica como veio. Sem diagrama
  anterior, o colado passa a ser o do código. Um fluxo e uma raia são o mesmo desenho: as faixas coladas num fluxo entram nele como
  grupos, e o passo de fluxo colado numa raia, sem faixa, fica de fora. Os nós de um fluxo e os de uma sequência não se distinguem
  sozinhos: com os dois no desenho, vale a linha de vida embaixo do nó. Duas grades que se cobrem leem o cartão de id novo como da colada.
- Trocar o papel no painel de propriedades repinta só o escolhido: num nó, o quadrado e o ícone; numa
  conexão, a linha. A cor da conexão não vai para o código: "Aplicar" a desfaz.

## Mermaid

O mesmo campo aceita `flowchart`, `graph`, `sequenceDiagram` (vira o [diagrama de sequência](#diagrama-de-sequencia)) e `erDiagram` (vira a [tabela](#tabela)): o código é convertido para a linguagem acima e passa
pelo mesmo layout. `{texto}` vira `forma: decisao` (losango) e `((texto))` vira `forma: terminal` (elipse); o cilindro `[(…)]` ganha o ícone de banco e as outras formas viram caixas, `-.->` vira
`-->`, `subgraph` vira grupo (um nó citado dentro dele entra nele, mesmo que já tenha aparecido fora); `style`, `classDef`, `click` e afins são ignorados com aviso. Ligar a
um `subgraph` e outros tipos de diagrama (`classDiagram`, `stateDiagram`, `gantt`…) não são lidos aqui.

No `erDiagram` entram as entidades (o apelido vira o nome), os campos com `PK` e `FK` e as relações; `..` vira `-->`. Saem com aviso, sem parar a
leitura, `UK`, o comentário do campo e a linha que não se lê, como a cardinalidade escrita por extenso (`one or more to many`).

# Linguagem de diagrama

No painel **Código do diagrama** (botão `<>` do editor, ou "Colar código" em "Novo desenho") o
diagrama é escrito e o layout é automático. "Aplicar" (ou Ctrl+Enter) desenha.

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

`externo` · `servico` · `seguranca` · `dados` · `mensageria` · `destaque`
(`external`, `service`, `security`, `data`, `messaging`, `highlight`). Sem papel, o nó usa o do
grupo; sem nenhum, `externo`.

### Ícones

| PT | EN | PT | EN |
|---|---|---|---|
| globo | globe | rede | network |
| servidor | server | celular | phone |
| escudo | shield | computador | monitor |
| cubo | box | codigo | code |
| banco | database | terminal | terminal |
| usuario | user | relogio | clock |
| usuarios | users | engrenagem | gear |
| nuvem | cloud | ia | ai |
| fila | queue | funcao | function |
| chave | key | disco | disk |
| cadeado | lock | conteiner | container |
| email | mail | arquivo | file |
| pasta | folder | | |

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
| `cor` | `pastel`, `forte`, `contorno` | Como quadrados, ícones e grupos são pintados |
| `acabamento` | `limpo`, `esboco` | Traço reto ou à mão |
| `tipo` | `inter`, `mono`, `manuscrita` | Fonte do nome dos nós (a manuscrita ganha 4 px) |
| `conector` | `cotovelo`, `reto`, `arco` | Desenho das linhas; no `reto`, a que passaria por cima de um nó ou do nome dele continua em cotovelo. Seta feita à mão mantém o traçado |
| `texto` | `p`, `m`, `g` | Nome do nó em 13, 15 ou 17 px |

Fora `direcao`, as chaves só repintam: nós e grupos ficam onde estão. As mesmas escolhas estão no
painel **Estilo do diagrama**, que aparece sem nada selecionado; trocar ali atualiza o código.

O layout reserva a largura do maior nome (qualquer tipo e tamanho), então trocar o texto não faz um
nome alcançar o vizinho. Desenho aplicado antes disso ganha o espaço no próximo "Aplicar".

## Escrito pela IA

No editor, **Gerar diagrama** → "Texto para diagrama" faz a IA escrever o código desta página, que entra
pelo painel de código, como o código colado. O Mermaid colado à mão continua entrando direto, sem IA.

- **Foto, print ou PDF.** Com `DRAW_AI_VISION_MODEL` configurado, a mesma aba aceita um anexo (PNG, JPEG ou WebP até
  5 MiB; PDF até 10 MiB e 10 páginas). O texto vira uma dica opcional, e o arquivo não é guardado.
- **Tipo.** A IA escolhe o tipo pelo conteúdo e o diz na primeira linha, `// tipo: <tipo>`: `arquitetura`,
  `fluxo`, `sequencia`, `estados`, `implantacao`, `arvore` ou `dependencias`. A tabela "se você está
  mostrando… use…" é a de [`third_party/diagram-design/SKILL.md`](https://github.com/renatobardi/oute-draw/blob/main/third_party/diagram-design/SKILL.md),
  reduzida ao que a linguagem desenha (nós, grupos e conexões).
- **Orçamento.** Um **quadro** é um grupo do nível de cima com tudo o que há dentro dele; os nós fora de
  grupo formam outro quadro. Cada quadro tem até **9 nós e 12 conexões**; a conexão entre dois quadros conta
  nos dois. Com mais que isso, a IA faz um grupo "Visão geral" e um grupo por detalhe, no mesmo código.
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
  | `add_edge` | `from`, `to`, `async`, `label` |
  | `update_edge` | `from`, `to`, e `async` e/ou `label` (`null` limpa o rótulo) |
  | `remove_edge` | `from`, `to` |
  | `add_group` | `id` (novo), `name`, `role`, `parent` |
  | `update_group` | `id`, e `name`, `role`, `parent` (`null` limpa o papel ou tira do grupo de cima) |
  | `remove_group` | `id` (o que havia dentro sobe um nível) |

- **O que o servidor confere**, com o mesmo código da linguagem (`web/src/dsl/ops.ts`): operação desconhecida,
  campo que a operação não tem, valor de tipo errado, nó com `shape` e `icon` ao mesmo tempo (para dar forma a um nó com ícone, mande `"icon": null` na mesma operação), id de nó ou grupo que não existe, id novo que já existe,
  ligação que não existe (ou que existe duas vezes e a operação não diz qual), grupo dentro de si mesmo, mais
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

## PlantUML

O mesmo campo aceita PlantUML (`@startuml`) de componentes, classes, casos de uso e implantação, convertido para a
linguagem acima; o que entra e o que não entra está em [Outros formatos](formatos.md).

## Código e desenho em sincronia

- O código atualiza quando o desenho muda o que ele diz: renomear um nó, um grupo ou uma conexão;
  trocar o papel; tracejar uma conexão; religar uma seta; apagar; copiar um nó; ligar dois nós do
  diagrama com uma seta feita à mão.
- Mover ou redimensionar não muda o código, e "Aplicar" refaz o layout.
- Enquanto o desenho diz o mesmo que o texto escrito, o texto fica como está. Quando o desenho
  muda, o código é reescrito na forma canônica e **os comentários se perdem**.
- Texto escrito e não aplicado continua no campo ao fechar e reabrir o painel, enquanto o desenho
  estiver aberto; recarregar a página o descarta.
- O que foi feito à mão (formas, textos, setas soltas) não entra no código, e "Aplicar" não o toca. A
  chave `cor` repinta o que, feito à mão, tem papel.
- Há um diagrama por código em cada desenho.
- Trocar o papel no painel de propriedades repinta só o escolhido: num nó, o quadrado e o ícone; numa
  conexão, a linha. A cor da conexão não vai para o código: "Aplicar" a desfaz.

## Mermaid

O mesmo campo aceita `flowchart` e `graph`: o código é convertido para a linguagem acima e passa
pelo mesmo layout. `{texto}` vira `forma: decisao` (losango) e `((texto))` vira `forma: terminal` (elipse); o cilindro `[(…)]` ganha o ícone de banco e as outras formas viram caixas, `-.->` vira
`-->`, `subgraph` vira grupo (um nó citado dentro dele entra nele, mesmo que já tenha aparecido fora); `style`, `classDef`, `click` e afins são ignorados com aviso. Ligar a
um `subgraph` e outros tipos de diagrama não são lidos aqui.

# Sintaxe de raia, tabela e grade

Proposta da [issue #438](https://github.com/renatobardi/oute-draw/issues/438), parte do épico
[#410](https://github.com/renatobardi/oute-draw/issues/410). Segue a
[Decisão do Bardi (2026-12-27)](https://github.com/renatobardi/oute-draw/issues/438#issuecomment-8122356385):
opção A nas cinco perguntas, D1 a D5. O que este documento decide além disso está em
"Decisões pequenas", com a recomendação do autor.

Quem implementa: [#439](https://github.com/renatobardi/oute-draw/issues/439) (raia),
[#440](https://github.com/renatobardi/oute-draw/issues/440) (tabela) e
[#441](https://github.com/renatobardi/oute-draw/issues/441) (grade). Quem usa os exemplos:
[#442](https://github.com/renatobardi/oute-draw/issues/442) (2 modelos de raia),
[#443](https://github.com/renatobardi/oute-draw/issues/443) (5 de tabela) e
[#444](https://github.com/renatobardi/oute-draw/issues/444) (12 de grade).

Conferido na `main` em `9b94727`. Nenhum código muda com este documento.

## Resumo

| Modo | Liga com (D1) | O que há dentro | Seta (D5) |
|---|---|---|---|
| Raia | `raia` / `swimlane` | Um `grupo` por faixa (D2), passos dentro dele | Aceita, entre passos de qualquer faixa |
| Tabela com entidades | `tabela` / `table` | Entidades com campos (D3), relações com cardinalidade nas pontas | Aceita, entre entidades |
| Tabela simples | `tabela` / `table` | `colunas:` e uma `linha:` por linha (D3) | Recusada, com mensagem |
| Grade | `grade` / `grid` | `colunas:`, `linhas:`, `eixos:` e cartões com `[coluna, linha, largura]` (D4) | Recusada, com mensagem |

## O que já vale hoje e não muda

- **Uma instrução por linha** (ou separadas por `;`), com erro por linha e coluna (`web/src/dsl/parser.ts:1-2@9b94727`).
- **O modo liga na primeira linha.** `sequencia`, sozinha na linha e antes de qualquer nó, grupo, conexão ou anotação, liga o
  modo de sequência (`web/src/dsl/parser.ts:388-397@9b94727`); `Diagram.kind` guarda o modo (`web/src/dsl/model.ts:90@9b94727`).
  Os três modos novos seguem a mesma regra (D1).
- **`erDiagram` do Mermaid é recusado hoje** (`web/src/dsl/index.ts:26-37@9b94727`).
- **Nenhuma palavra de raia, tabela ou grade** está em `KEYWORDS` (`web/src/dsl/vocab.ts:6-9@9b94727`).

## Código salvo hoje continua valendo

Toda forma nova, fora a palavra do modo, é erro no parser de hoje. Conferido com o parser da `main` em `9b94727`, rodando
`parseDsl` em cada caso (`node --experimental-strip-types`, Node 26.15.0):

| Código | Hoje |
|---|---|
| `raia`, `tabela`, `grade`, `swimlane`, sozinhas na primeira linha | Um **nó** com esse id |
| `usuario "Usuário" { id: uuid chave; dono: uuid ref }` | Erro `1:19 Esperado o fim da linha.` |
| `usuario 1 > * desenho : cria` (com os dois nós declarados antes) | Erro `3:1 O nó "usuario" já foi declarado na linha 1.` |
| `a > 0..* b` | Erro `3:5 Falta o nó de destino da conexão.` |
| `colunas: "A", "B"` · `linhas: "A", "B"` · `eixos: "X", "Y"` · `linha: "Especificar", R, A` · `colunas: 4` | Erro `Esperado o fim da linha.` |
| `c1 "Cartão" [coluna: "X", linha: "Y", largura: 2]` | Erro `1:14 Atributo desconhecido "coluna".` |

Como repetir, da raiz do repositório, num arquivo `hoje.mts`:

```ts
import { parseDsl } from "./web/src/dsl/parser.ts";
for (const code of ["raia\na > b", 'usuario "Usuário" { id: uuid chave; dono: uuid ref }', "usuario\ndesenho\nusuario 1 > * desenho : cria",
  "a\nb\na > 0..* b", 'colunas: "A", "B"', 'linha: "Especificar", R, A', 'c1 "Cartão" [coluna: "X", linha: "Y", largura: 2]', "colunas: 4"]) {
  const r = parseDsl(code);
  console.log(JSON.stringify(code), r.errors.map((e) => `${e.line}:${e.column} ${e.message}`), r.diagram.nodes.map((n) => n.id));
}
```

`node --experimental-strip-types --no-warnings hoje.mts`

Então:

- Código que hoje desenha continua desenhando igual: nenhuma forma nova casa com código válido de hoje.
- **O risco é o mesmo já aceito na `sequencia`** (`docs/dsl.md:276-279@9b94727`): código salvo cujo primeiro nó seja `raia`,
  `tabela`, `grade`, `swimlane`, `table` ou `grid`, sozinho na linha, passa a ligar o modo. Para mantê-lo nó, escreva
  `tabela "tabela"`. O `docs/dsl.md` diz isso na seção de cada modo.
- As palavras novas (`colunas`, `linhas`, `eixos`, `linha`, `coluna`, `largura` e as de campo) só valem **dentro** do modo delas.
  Fora dele, continuam dando o erro de hoje.

## Vocabulário, em português e em inglês

Como no resto da linguagem, PT e EN valem do mesmo jeito, e acentos são opcionais (`docs/dsl.md:65-68@9b94727`).

| PT | EN | Onde vale | O quê |
|---|---|---|---|
| `raia` | `swimlane` | Primeira linha | Liga o modo raia |
| `tabela` | `table` | Primeira linha | Liga o modo tabela |
| `grade` | `grid` | Primeira linha | Liga o modo grade |
| `grupo` | `group` | Raia | Uma faixa |
| `chave` | `key` | Campo de entidade | Chave primária (PK) |
| `ref` | `ref` | Campo de entidade | Chave estrangeira (FK) |
| `colunas:` | `columns:` | Tabela simples e grade | Nomes das colunas, em ordem |
| `linha:` | `row:` | Tabela simples | Uma linha de células |
| `linhas:` | `rows:` | Grade | Nomes das linhas, em ordem |
| `eixos:` | `axes:` | Grade | Nome do eixo horizontal e do vertical |
| `coluna` | `column` | Atributo de cartão | Em que coluna o cartão fica |
| `linha` | `row` | Atributo de cartão | Em que linha o cartão fica |
| `largura` | `span` | Atributo de cartão | Quantas colunas o cartão ocupa (padrão 1) |

Cardinalidade não tem palavra: `1`, `0..1`, `1..*`, `0..*` e `*` valem nas duas línguas.

## Raia

### Sintaxe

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

Em inglês:

```
swimlane
style direction: right
group "Customer" {
  order "Places the order" [shape: terminal]
}
group "Sales" {
  check "Checks the order"
}
order > check
```

### Regras

- **Faixa** é um `grupo` do nível de cima (D2). As faixas saem na ordem do código.
- **Passo** é um nó dentro de uma faixa, com tudo o que um nó já tem: rótulo, `icone`, `forma`, `legenda` e `papel`.
- **Coluna do passo** vem da ordem das conexões: um passo sem conexão que chega a ele fica na coluna 1; os outros ficam
  uma coluna depois do mais à frente dos que chegam a eles. Conexão que fecharia um ciclo, lida na ordem do código, não
  empurra coluna: é desenhada, mas não move o passo. Passos sem nenhuma conexão ficam na coluna 1, na ordem do código.
- **Duas faixas no mesmo passo** não existem: um nó está em uma faixa só, como hoje está em um grupo só.
- **`estilo direcao`** escolhe a orientação: `direita` e `esquerda` põem as faixas em linhas, uma embaixo da outra, e os
  passos andam na horizontal; `baixo` e `cima` põem as faixas em colunas, e os passos andam na vertical. Sem `direcao`,
  vale `direita`.
- **Erros**, cada um com linha e coluna:
  - grupo dentro de grupo: `Na raia, a faixa não tem faixa dentro: tire o grupo de dentro.`;
  - nó fora de faixa: `Na raia, todo passo fica numa faixa: ponha "<id>" dentro de um grupo.`.
- **Seta** entre passos é aceita, na mesma faixa ou entre faixas (D5). A seta entre faixas não passa sobre passo (critério
  da #439).
- `titulo:`, `nota` e `destaque` valem como hoje (seção "Decisões pequenas", DP-1).

### Do desenho para o código

| Ação no desenho | Código |
|---|---|
| Renomear passo, faixa ou seta | Muda o rótulo, o nome do grupo ou o rótulo da conexão |
| Tracejar uma seta, trocar papel, ligar dois passos com seta feita à mão | Muda o código, como hoje (`docs/dsl.md:303-305@9b94727`) |
| Apagar passo ou faixa | Sai do código; apagar a faixa tira os passos dela |
| Arrastar passo para outra faixa ou outra coluna | **Não muda o código**: "Aplicar" o devolve ao lugar calculado (DP-4) |

**O que se perde:** comentários, quando o código é reescrito na forma canônica (`docs/dsl.md:307-308@9b94727`); posições
feitas à mão; a coluna escolhida à mão, porque a coluna vem só das conexões.

## Tabela

Um código de tabela tem **entidades** ou é uma **tabela simples**, nunca os dois (D3). Misturar é erro:
`Na tabela, ou entidades, ou colunas e linhas: tire um dos dois.`

### Tabela com entidades: sintaxe

```
tabela
usuario "Usuário" { id: uuid chave; nome: texto; email: texto }
desenho "Desenho" {
  id: uuid chave
  titulo: texto
  dono: uuid ref
}
usuario 1 > * desenho : cria
```

Em inglês:

```
table
user "User" { id: uuid key; name: text }
drawing "Drawing" { id: uuid key; owner: uuid ref }
user 1 > * drawing : creates
```

### Tabela com entidades: regras

- **Entidade:** `id "Nome" { campos }`. Os campos ficam numa linha, separados por `;`, ou um por linha até o `}`.
- **Campo:** `nome: tipo`, e depois `chave` (PK), `ref` (FK) ou os dois. O tipo é uma palavra, ou um texto entre aspas.
  Campo sem tipo vale (DP-2).
- **Relação:** `a <ponta> > <ponta> b : rótulo`. A ponta antes do `>` é a do lado de `a`; a de depois, a do lado de `b`.
  Valores: `1`, `0..1`, `1..*`, `0..*` e `*`. Nenhum deles pode ser id, porque um id começa por letra ou `_`
  (`web/src/dsl/parser.ts:6@9b94727`).
- **Sem ponta** vale: a relação sai como linha simples. Uma ponta só (`a 1 > b`) também vale.
- **`-->`** é a relação não identificadora (tracejada), como o `..` do Mermaid.
- **Desenho das pontas:** pé de galinha. `1` é um traço, `0..1` é círculo e traço, `1..*` é traço e pé, `0..*` e `*` são
  círculo e pé. `*` e `0..*` desenham igual, e o código guarda o que foi escrito (DP-3).
- **Seta** entre entidades é aceita (D5).

### Tabela simples: sintaxe

```
tabela
colunas: "Atividade", "Ana", "Bruno"
linha: "Especificar", R, A
linha: "Construir", A, R
```

Em inglês:

```
table
columns: "Activity", "Ana", "Bruno"
row: "Specify", R, A
```

### Tabela simples: regras

- **`colunas:`** vem uma vez, antes de qualquer `linha:`. A primeira coluna é a de cabeçalho das linhas.
- **`linha:`** traz uma célula por coluna, na ordem das colunas. Célula é uma palavra ou um texto entre aspas; `""` é
  célula vazia.
- **Número de células** diferente do de colunas é erro: `A linha tem 2 células e a tabela, 3 colunas.`
- **Seta** é recusada (D5): `Na tabela simples não há setas: as células são texto. Para ligar, use entidades.`
- **Nó, grupo e entidade** são recusados na tabela simples, pela regra de não misturar.

### Do desenho para o código

| Ação no desenho | Código |
|---|---|
| Renomear entidade | Muda o nome da entidade |
| Editar o texto de um campo | Muda o campo; texto que não se lê como campo deixa o código como estava (DP-5) |
| Trocar a ponta de uma relação no editor | Muda a cardinalidade, quando o editor tiver o pé de galinha (#440) |
| Apagar entidade | Sai do código com as relações dela |
| Editar o texto de uma célula da tabela simples | Muda a célula |
| Arrastar entidade ou redimensionar a tabela | Não muda o código |

**O que se perde:** comentários; posições feitas à mão; e, no `*` desenhado como `0..*`, nada no código, porque ele guarda o
escrito (DP-3).

## Grade

### Sintaxe

```
grade
colunas: "Descobrir", "Construir", "Entregar"
linhas: "Agora", "Depois"
eixos: "Etapa", "Quando"
c1 "Login com Google" [coluna: "Descobrir", linha: "Agora"]
c2 "Painel" [coluna: "Construir", linha: "Agora", largura: 2]
```

Em inglês:

```
grid
columns: "Discover", "Build", "Ship"
rows: "Now", "Later"
c1 "Google sign-in" [column: "Discover", row: "Now"]
c2 "Dashboard" [column: "Build", row: "Now", span: 2]
```

### Regras

- **`colunas:`** é obrigatória e vem antes do primeiro cartão. **`linhas:`** é opcional: sem ela, a grade tem uma linha só,
  sem nome. **`eixos:`** é opcional e traz um ou dois nomes: o do eixo horizontal (embaixo) e o do vertical (à esquerda,
  girado, como pede a #441).
- **Colunas e linhas sem nome:** `colunas: 4` e `linhas: 2` criam colunas e linhas sem cabeçalho, citadas pelo número,
  `[coluna: 1]` (DP-6). Serve ao painel em blocos e ao wireframe.
- **Cartão** é um nó, com tudo o que um nó já tem, mais `coluna`, `linha` e `largura` (D4).
  - `coluna` é obrigatória; `linha` é obrigatória quando há `linhas:`.
  - `largura` ocupa as colunas seguintes, à direita. Passar da última coluna é erro:
    `O cartão "<id>" começa em "<coluna>" e não cabe em <n> colunas.`
  - Vários cartões na mesma célula empilham na vertical, na ordem do código. O teto por célula é da #441.
- **Erros:** coluna ou linha que não foi declarada (`Coluna "<nome>" não foi declarada.`); cartão sem `coluna`.
- **Seta** é recusada (D5): `Na grade, os cartões não se ligam: a célula já diz a relação. Para ligar passos, use a raia.`
- **Grupo** é recusado: `A grade não tem grupos: são colunas, linhas e cartões.`
- `estilo direcao` não vale na grade, como na sequência (`docs/dsl.md:272@9b94727`); `cor`, `acabamento`, `tipo` e `texto`
  valem.

### Do desenho para o código

| Ação no desenho | Código |
|---|---|
| Renomear cartão, coluna, linha ou eixo | Muda o texto no código |
| Trocar papel do cartão | Muda o `papel` |
| Apagar cartão | Sai do código |
| Arrastar cartão para outra célula | **Não muda o código**: "Aplicar" o devolve à célula escrita (DP-4) |
| Desenhar uma seta à mão entre cartões | Fica como desenho à mão, fora do código, porque a grade não tem setas |

**O que se perde:** comentários; posições e tamanhos feitos à mão; a seta feita à mão não vai para o código.

## Seta entre células e Mermaid `erDiagram`

**Seta entre células (D5):**

| Modo | Seta |
|---|---|
| Raia | Aceita: entre passos da mesma faixa ou de faixas diferentes |
| Tabela com entidades | Aceita: é a relação |
| Tabela simples | Recusada, com a mensagem de "Tabela simples: regras" |
| Grade | Recusada, com a mensagem de "Grade", seção "Regras" |

**Mermaid `erDiagram` (D5)** deixa de ser recusado e entra no modo `tabela`, com entidades, campos `PK` e `FK` e
cardinalidade. Conversão:

| Mermaid | Linguagem do Draw |
|---|---|
| `CLIENTE { string id PK }` | `CLIENTE "CLIENTE" { id: string chave }` |
| `string dono FK` | `dono: string ref` |
| `PK, FK` | `chave ref` |
| <code>&#124;&#124;</code> (exatamente um) | `1` |
| <code>&#124;o</code> e <code>o&#124;</code> (zero ou um) | `0..1` |
| <code>}&#124;</code> e <code>&#124;{</code> (um ou mais) | `1..*` |
| `}o` e `o{` (zero ou mais) | `0..*` |
| `--` (identificadora) | `>` |
| `..` (não identificadora) | `-->` |
| `: "rótulo"` | `: rótulo` |

Entram com aviso, sem parar a leitura, como os avisos de `style` e `classDef` no flowchart (`docs/dsl.md:318-322@9b94727`):
`UK`, o comentário do campo (`"texto"` no fim), o apelido de entidade (`CLIENTE["Cliente"]`) e qualquer linha que o
conversor não lê. O `subgraph` do Mermaid não liga a raia: um flowchart com `subgraph` continua entrando como diagrama
comum. O PlantUML não muda.

## O que a IA e o `edit_scene` respondem na primeira versão

A IA e o `edit_scene` ficam fora das três sintaxes na primeira versão (corpo da #438, "Preparo para rodada"). O que cada um
responde:

| Quem | Diante de quê | Resposta |
|---|---|---|
| "Texto para diagrama" e "Foto, print ou PDF" (`POST /api/ai/...`, `internal/server/ai.go`) | A IA devolve código que liga `raia`, `tabela` ou `grade` | Recusado como o tipo errado de hoje (`internal/server/ai.go:205-212@9b94727`): volta à IA **uma vez** com o erro `1:1: the modes raia, tabela and grade are not available to the AI: use one of the types`; na segunda, 422 `invalid_diagram` e nada entra no desenho. Os sete tipos da IA (`internal/server/ai_dsl.go:14-30@9b94727`) não mudam |
| "Editar o desenho" (`POST /api/ai/edit-diagram`) | Desenho cujo código está num modo novo | Recusado **antes** de chamar a IA, sem gastar crédito (DP-7), com 422 `invalid_edit` e a mensagem `A edição com IA ainda não vale para raia, tabela e grade: mude o código no painel.` |
| `edit_scene` (MCP) e `POST /api/v1/scenes/{id}/code/ops` | Desenho cujo código está num modo novo | Recusa **todas** as operações, nada é salvo, com `edit_scene ainda não vale para raia, tabela e grade: use update_scene ou apply_diff com o código.` |
| `create_scene`, `update_scene`, `apply_diff` | Código num modo novo | **Aceito**: é a linguagem, como colar o código no painel |
| `get_scene`, `list_elements`, `export_image`, `export_scene` | Desenho num modo novo | Como hoje: devolvem o código, as formas e a imagem |
| `review_scene` | Desenho num modo novo | Recusado com mensagem, sem gastar crédito (DP-8) |

Cada recusa tem teste nas issues de layout (#439, #440 e #441: "recusam o modo novo com mensagem clara (teste)"). O guia
do MCP (`internal/server/agent_mcp.go`) diz que as três sintaxes valem em `create_scene`, `update_scene` e `apply_diff`, e
não em `edit_scene`.

## Os 19 modelos

Etapas propostas nos corpos de #442, #443 e #444; quem fecha a etapa é a sessão de cada uma. Cada exemplo tem até 9 nós e
12 ligações por quadro, o orçamento de hoje (`internal/dsl/dsl.go:40-41@9b94727`); o orçamento de cada modo é definido
nas issues de layout.

### Raia (2, #442)

#### 1. Processo entre áreas

Etapa proposta: `requisitos`.

```
raia
estilo direcao: direita
titulo: Do pedido à entrega

grupo "Cliente" {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe o produto" [forma: terminal]
}
grupo "Vendas" {
  conferir "Confere o pedido"
  estoque "Tem estoque?" [forma: decisao]
  separar "Separa e envia" [icone: pacote]
}
grupo "Financeiro" {
  cobrar "Emite a cobrança" [icone: custo]
  pago "Pagamento ok?" [forma: decisao]
}

pedir > conferir > estoque
estoque > cobrar : sim
estoque --> pedir : não, avisa o cliente
cobrar > pago
pago > separar : sim
separar > receber
```

Colunas: `pedir` 1, `conferir` 2, `estoque` 3, `cobrar` 4, `pago` 5, `separar` 6, `receber` 7. A conexão
`estoque --> pedir` fecharia um ciclo e não empurra `pedir`.

#### 2. Jornada com service blueprint

Etapa proposta: `descobrir`.

```
raia
estilo direcao: direita
titulo: Abrir conta no app

grupo "Cliente" {
  baixa "Baixa o app" [icone: celular]
  envia "Envia os documentos" [icone: documento]
  usa "Faz o primeiro Pix"
}
grupo "Linha de frente" {
  boas "Tela de boas-vindas"
  aviso "Avisa que a conta abriu" [icone: notificacao]
}
grupo "Bastidores" {
  analisa "Analisa os documentos" [icone: busca]
}
grupo "Sistemas de apoio" {
  kyc "Serviço de KYC" [icone: escudo, papel: seguranca]
  conta "Cria a conta" [icone: banco, papel: dados]
}

baixa > boas > envia > analisa
analisa > kyc : consulta
kyc > conta : aprovado
conta > aviso > usa
```

O que não entra: as linhas de interação e de visibilidade do blueprint são a borda entre faixas, sem nome próprio.

### Tabela (5, #443)

#### 3. Entidade-relação

Substitui o "Modelo de dados" de hoje (`web/src/models/data-model.ts@9b94727`): id `data-model`, nome "Modelo de dados" e
frase "Entidades e relações" não mudam. Etapa de hoje: `desenhar`.

```
tabela
titulo: Modelo de dados do Draw

usuario "Usuário" { id: uuid chave; nome: texto; email: texto }
desenho "Desenho" { id: uuid chave; titulo: texto; dono: uuid ref }
versao "Versão" { id: uuid chave; desenho: uuid ref; criada: data }
comentario "Comentário" { id: uuid chave; desenho: uuid ref; autor: uuid ref }

usuario 1 > * desenho : cria
desenho 1 > 1..* versao : guarda
desenho 1 > 0..* comentario : recebe
usuario 1 > 0..* comentario : escreve
```

#### 4. Diagrama de classes

Etapa proposta: `desenhar`.

```
tabela
titulo: Biblioteca

pessoa "Pessoa" { nome: texto; email: texto }
autor "Autor" { bio: texto }
livro "Livro" { isbn: texto chave; titulo: texto }
emprestimo "Empréstimo" { inicio: data; fim: data }

autor 1..* > * livro : escreve
pessoa 1 > 0..* emprestimo : pega
emprestimo * > 1 livro : de
```

O que não entra: **método** e **herança** (`autor` é uma `pessoa`) não têm sintaxe. A #443 já permite deixar o modelo
fora, com o motivo. Recomendação do autor: deixar fora até a linguagem ter herança, porque um diagrama de classes sem
herança engana quem o usa.

#### 5. RACI

Etapa proposta: `planejar`.

```
tabela
titulo: RACI do lançamento
colunas: "Atividade", "Produto", "Engenharia", "Design", "Suporte"
linha: "Especificar", A, R, C, I
linha: "Desenhar as telas", A, C, R, I
linha: "Construir", I, A, C, ""
linha: "Testar", C, A, I, R
linha: "Anunciar", A, I, C, R
```

#### 6. Matriz requisito × teste

Etapa proposta: `testar`.

```
tabela
titulo: Rastreabilidade
colunas: "Requisito", "T1 login", "T2 convite", "T3 exportar", "T4 lixeira"
linha: "RF-01 Entrar com Google", x, "", "", ""
linha: "RF-02 Convidar por e-mail", x, x, "", ""
linha: "RF-03 Exportar PNG", "", "", x, ""
linha: "RF-04 Restaurar da lixeira", "", "", "", x
```

#### 7. Quem faz o quê (pessoa × agente)

Etapa proposta: `ia-dados`.

```
tabela
titulo: Pessoa e agente
colunas: "Tarefa", "Pessoa", "Agente"
linha: "Escrever a issue", faz, revisa
linha: "Escrever o código", revisa, faz
linha: "Rodar os testes", "", faz
linha: "Aprovar o merge", faz, ""
linha: "Aplicar no host", aprova, "propõe o script"
```

### Grade (12, #444)

#### 8. Story map

Etapa proposta: `requisitos`.

```
grade
titulo: Story map do editor
colunas: "Entrar", "Desenhar", "Compartilhar"
linhas: "Release 1", "Release 2"
h1 "Login com Google" [coluna: "Entrar", linha: "Release 1"]
h2 "Caixas e setas" [coluna: "Desenhar", linha: "Release 1"]
h3 "Link de leitura" [coluna: "Compartilhar", linha: "Release 1"]
h4 "Convite por e-mail" [coluna: "Entrar", linha: "Release 2"]
h5 "Código do diagrama" [coluna: "Desenhar", linha: "Release 2"]
h6 "Ícones" [coluna: "Desenhar", linha: "Release 2"]
h7 "Comentários" [coluna: "Compartilhar", linha: "Release 2"]
```

#### 9. Event storming

Etapa proposta: `descobrir`.

```
grade
titulo: Pedido online
colunas: "Pedido", "Pagamento", "Entrega"
linhas: "Comando", "Evento", "Política"
e1 "Fazer pedido" [coluna: "Pedido", linha: "Comando", papel: servico]
e2 "Pedido feito" [coluna: "Pedido", linha: "Evento", papel: mensageria]
e3 "Pagar" [coluna: "Pagamento", linha: "Comando", papel: servico]
e4 "Pagamento aprovado" [coluna: "Pagamento", linha: "Evento", papel: mensageria]
e5 "Se aprovado, separar" [coluna: "Pagamento", linha: "Política", papel: seguranca]
e6 "Pedido enviado" [coluna: "Entrega", linha: "Evento", papel: mensageria]
```

O que não entra: a seta entre comando e evento (D5); a ordem fica pela coluna.

#### 10. Matriz impacto × esforço

Etapa proposta: `planejar`.

```
grade
titulo: Priorização
colunas: "Pouco esforço", "Muito esforço"
linhas: "Alto impacto", "Baixo impacto"
eixos: "Esforço", "Impacto"
p1 "Atalhos de teclado" [coluna: "Pouco esforço", linha: "Alto impacto", papel: destaque]
p2 "Modo escuro" [coluna: "Pouco esforço", linha: "Alto impacto"]
p3 "Edição ao vivo" [coluna: "Muito esforço", linha: "Alto impacto"]
p4 "Novo ícone" [coluna: "Pouco esforço", linha: "Baixo impacto"]
p5 "App de desktop" [coluna: "Muito esforço", linha: "Baixo impacto"]
```

#### 11. Painel em blocos (bento)

Etapa proposta: `desenhar`. Usa colunas e linhas sem nome (DP-6).

```
grade
titulo: Painel do produto
colunas: 4
linhas: 2
b1 "Usuários ativos" [coluna: 1, linha: 1, largura: 2, icone: usuarios]
b2 "Erros" [coluna: 3, linha: 1, icone: alerta]
b3 "Custo" [coluna: 4, linha: 1, icone: custo]
b4 "Tendência" [coluna: 1, linha: 2, icone: tendencia]
b5 "Lançamentos" [coluna: 2, linha: 2, largura: 3, icone: lancamento]
```

O que não entra: bloco que ocupa duas linhas; só a largura cresce (D4).

#### 12. Mapa de riscos

Etapa proposta: `decidir-proteger`.

```
grade
titulo: Riscos do lançamento
colunas: "Baixo", "Médio", "Alto"
linhas: "Provável", "Possível", "Raro"
eixos: "Impacto", "Probabilidade"
r1 "Banco sem backup" [coluna: "Alto", linha: "Possível", papel: destaque, icone: banco]
r2 "Cota da IA" [coluna: "Médio", linha: "Provável", icone: ia]
r3 "Certificado vence" [coluna: "Alto", linha: "Raro", icone: cadeado]
r4 "Fonte não carrega" [coluna: "Baixo", linha: "Possível"]
```

#### 13. Cronograma com marcos

Etapa proposta: `planejar`.

```
grade
titulo: Cronograma do trimestre
colunas: "Jan", "Fev", "Mar", "Abr"
linhas: "Produto", "Engenharia", "Marcos"
t1 "Pesquisa" [coluna: "Jan", linha: "Produto"]
t2 "Protótipo" [coluna: "Fev", linha: "Produto", largura: 2]
t3 "Backend" [coluna: "Jan", linha: "Engenharia", largura: 3]
t4 "Testes" [coluna: "Abr", linha: "Engenharia", icone: teste]
m1 "Beta" [coluna: "Mar", linha: "Marcos", icone: bandeira]
m2 "Lançamento" [coluna: "Abr", linha: "Marcos", icone: lancamento]
```

#### 14. Roadmap

Substitui o desenho fixo de hoje (`web/src/models/roadmap.ts@9b94727`): id `roadmap`, nome "Roadmap" e frase "Fases,
marcos e gates" não mudam. Etapa de hoje: `planejar`.

```
grade
titulo: Roadmap
colunas: "Descoberta", "Construção", "Entrega"
linhas: "Produto", "Plataforma", "Gates"
f1 "Entrevistas" [coluna: "Descoberta", linha: "Produto"]
f2 "Editor e galeria" [coluna: "Construção", linha: "Produto", largura: 2]
f3 "Banco e backup" [coluna: "Descoberta", linha: "Plataforma", largura: 2, papel: dados]
f4 "Monitoramento" [coluna: "Entrega", linha: "Plataforma"]
g1 "Gate de escopo" [coluna: "Descoberta", linha: "Gates", icone: aprovacao]
g2 "Gate de lançamento" [coluna: "Entrega", linha: "Gates", icone: aprovacao]
```

#### 15. Estratégia de testes

Etapa proposta: `testar`.

```
grade
titulo: Estratégia de testes
colunas: "Unidade", "Integração", "Ponta a ponta", "Manual"
linhas: "O quê", "Quando"
s1 "Funções da linguagem" [coluna: "Unidade", linha: "O quê", icone: codigo]
s2 "Rotas com banco real" [coluna: "Integração", linha: "O quê", icone: banco]
s3 "Fluxo de login" [coluna: "Ponta a ponta", linha: "O quê", icone: computador]
s4 "Telas novas" [coluna: "Manual", linha: "O quê", icone: checklist]
s5 "A cada push" [coluna: "Unidade", linha: "Quando", largura: 2, icone: ciclo]
s6 "Antes do deploy" [coluna: "Ponta a ponta", linha: "Quando", largura: 2, icone: prazo]
```

#### 16. Go/no-go

Etapa proposta: `entregar`.

```
grade
titulo: Go/no-go do lançamento
colunas: "Pronto", "Com ressalva", "Bloqueia"
linhas: "Produto", "Engenharia", "Segurança"
k1 "Textos revisados" [coluna: "Pronto", linha: "Produto", icone: checklist]
k2 "Ajuda incompleta" [coluna: "Com ressalva", linha: "Produto", icone: alerta]
k3 "Testes verdes" [coluna: "Pronto", linha: "Engenharia", icone: teste]
k4 "Backup sem restauro" [coluna: "Bloqueia", linha: "Engenharia", icone: bloqueio, papel: destaque]
k5 "Auditoria feita" [coluna: "Pronto", linha: "Segurança", icone: escudo]
```

#### 17. Linha do tempo do postmortem

Etapa proposta: `operar-encerrar`.

```
grade
titulo: Queda do editor, 12/12
colunas: "14:02", "14:10", "14:25", "15:40"
linhas: "O que aconteceu", "O que fizemos"
a1 "Erro 502 no editor" [coluna: "14:02", linha: "O que aconteceu", icone: alerta]
a2 "Alerta do monitor" [coluna: "14:10", linha: "O que aconteceu", icone: notificacao]
a3 "Disco cheio no LXC" [coluna: "14:25", linha: "O que aconteceu", icone: disco]
a4 "Plantão acionado" [coluna: "14:10", linha: "O que fizemos", icone: usuario]
a5 "Logs limpos" [coluna: "14:25", linha: "O que fizemos", icone: ferramenta]
a6 "Serviço de volta" [coluna: "15:40", linha: "O que fizemos", icone: aprovacao]
```

#### 18. Retro

Substitui o desenho fixo de hoje (`web/src/models/retro.ts@9b94727`): id `retro`, nome "Retro" e frase "Bom, a melhorar,
ações" não mudam. Etapa de hoje: `operar-encerrar`.

```
grade
titulo: Retro da sprint
colunas: "Foi bem", "Pode melhorar", "Ações"
b1 "Deploy sem susto" [coluna: "Foi bem"]
b2 "Revisão rápida" [coluna: "Foi bem"]
m1 "Testes lentos" [coluna: "Pode melhorar"]
m2 "Issues sem critério" [coluna: "Pode melhorar"]
a1 "Paralelizar os testes" [coluna: "Ações", icone: checklist]
a2 "Modelo de issue" [coluna: "Ações", icone: documento]
```

Sem `linhas:`: a grade tem uma linha, e os cartões empilham em cada coluna, na ordem do código.

#### 19. Wireframe

Etapa proposta: `desenhar`. Usa colunas e linhas sem nome (DP-6).

```
grade
titulo: Tela de desenhos
colunas: 3
linhas: 3
w1 "Cabeçalho · logo, busca, conta" [coluna: 1, linha: 1, largura: 3]
w2 "Menu · coleções" [coluna: 1, linha: 2]
w3 "Lista de desenhos" [coluna: 2, linha: 2, largura: 2]
w4 "Rodapé · ajuda, termos" [coluna: 1, linha: 3, largura: 3]
```

O que não entra: altura de bloco, controles (campo, botão) e proporções livres. A #444 permite manter o wireframe como
desenho fixo se a grade não servir.

## Decisões pequenas

Decididas por este documento, não pelo Bardi; cada uma é recomendação do autor e pode mudar na issue de layout que a usa,
dita no PR dela.

| # | Decisão | Por quê | Onde vale |
|---|---|---|---|
| DP-1 | `titulo:` vale nos três modos; `nota` e `destaque` valem na raia, nas entidades e na grade (alvo: nó ou grupo), e na tabela simples só `nota:` sem alvo | Entram depois do layout e não movem nada (`docs/dsl.md:57-58@9b94727`); a célula não tem id para ser alvo | #439, #440, #441 |
| DP-2 | Campo de entidade sem tipo vale (`nome`) | Diagrama conceitual não tem tipo; o Mermaid exige, o Draw não precisa | #440 |
| DP-3 | `*` e `0..*` desenham igual, e o código guarda o escrito | Ida e volta sem trocar o texto de quem escreveu | #440 |
| DP-4 | Arrastar passo ou cartão para outra faixa ou célula não muda o código na primeira versão | É a regra de hoje: mover não muda o código (`docs/dsl.md:306@9b94727`) | #439, #441 |
| DP-5 | Texto de campo editado no desenho que não se lê como campo deixa o código como estava | Não quebrar o código por uma edição de texto | #440 |
| DP-6 | `colunas: N` e `linhas: N` criam colunas e linhas sem cabeçalho, citadas pelo número | O painel em blocos e o wireframe não têm nome de coluna; a forma é erro hoje (tabela da seção "Código salvo hoje continua valendo") | #441, #444 |
| DP-7 | A edição com IA recusa o modo novo antes de chamar a IA | Não gastar crédito num pedido que seria recusado | #439, #440, #441 |
| DP-8 | `review_scene` recusa os modos novos | A revisão é de arquitetura e segurança (`internal/server/agent_mcp.go:396@9b94727`) e gasta crédito de IA | #439, #440, #441 |
| DP-9 | Uma tabela simples por código | Duas matrizes no mesmo código pedem dois `colunas:`, e a ordem das linhas ficaria ambígua | #440 |

## Fontes

- Issue e decisão: [#438](https://github.com/renatobardi/oute-draw/issues/438),
  [Decisão do Bardi (2026-12-27)](https://github.com/renatobardi/oute-draw/issues/438#issuecomment-8122356385).
- Parser e modo de sequência: `web/src/dsl/parser.ts@9b94727`, `web/src/dsl/model.ts@9b94727`, `web/src/dsl/vocab.ts@9b94727`.
- Mermaid recusado: `web/src/dsl/index.ts:26-37@9b94727`.
- IA: `internal/server/ai.go:205-212@9b94727`, `internal/server/ai_dsl.go:14-30@9b94727`, orçamento em
  `internal/dsl/dsl.go:40-46@9b94727`.
- `edit_scene`: `internal/server/agent_edit.go@9b94727`, `web/src/dsl/ops.ts:325-328@9b94727` (a sequência já recusa
  `add_group`).
- Modelos de hoje: `web/src/models/{data-model,roadmap,retro}.ts@9b94727`, etapas em `web/src/models/types.ts:5-16@9b94727`.

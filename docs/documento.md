# Documento do desenho

Cada desenho tem um documento: texto rico com figuras que saem do próprio canvas. A troca fica no
cabeçalho do editor, em **Desenho | Documento**.

## Texto

Títulos (1 a 4), negrito, itálico, riscado, código na linha, link, listas, citação, bloco de código e
tabela. Os atalhos de Markdown valem enquanto se escreve: `# ` abre um título, `- ` uma lista, `> `
uma citação e três crases um bloco de código.

## Figuras

Uma figura aponta para um **slide** ou para uma **seleção** do canvas. Ela guarda só os ids, nunca a
imagem: quando o desenho muda, por quem for, a figura é desenhada de novo.

- No documento: **Inserir figura** lista os slides e a seleção atual do canvas.
- No canvas: botão direito, **Levar para o documento**. Um slide sozinho vira figura de slide.
- A figura de slide acompanha o que entra e sai dele. A de seleção fica com os elementos escolhidos.
- Slide ou seleção apagados: a figura avisa que não existem mais e volta se a exclusão for desfeita.

## Colaboração e acesso

O conteúdo é um CRDT (Yjs): quem escreve ao mesmo tempo não sobrescreve ninguém, nem depois de uma
queda de conexão. O desfazer só desfaz o que a própria pessoa fez. Quem abre por link vê o documento;
com link de edição, também escreve. A janela Compartilhar avisa isso. O histórico de versões é do canvas: restaurar uma versão não mexe
no documento. O arquivo `.draw` também não leva o documento. Duplicar o desenho copia os dois.

## Exportar

- **Markdown:** baixa um `.md`. Com figuras, baixa um `.zip` com `documento.md` e um SVG por figura em
  `figuras/`.
- **PDF:** abre a impressão do navegador (também com Ctrl+P ou ⌘P); escolha "Salvar como PDF". Texto e
  figuras saem em vetor, sempre em claro.

- **Workspace inteiro:** a [exportação do workspace](retencao.md) leva o documento de cada desenho em Markdown, sem as
  figuras. É o mesmo código, executado no servidor (`web/src/agent/document.ts`).

## Leitura por agente

A ferramenta `get_document` do MCP e `GET /api/v1/scenes/{id}/document` ([API](api.md#ler-o-documento-get_document))
devolvem o documento em Markdown. Só nessa leitura a figura sai como imagem com endereço próprio, para não se perder
na gravação:

```
![legenda](draw:figura/slide?ids=ID)
![legenda](draw:figura/selection?ids=ID1,ID2)
```

- `slide` ou `selection` diz o tipo de figura; `ids` são os ids do canvas, separados por vírgula, só com letras sem
  acento, dígitos, `_` e `-` (um id fora disso fica de fora, com aviso).
- A legenda vem numa linha só, com ``\ [ ] ( ) < > ` * _ ~ &`` protegidos por `\`. Sem legenda, fica vazia: `![](draw:…)`.
- Não é um endereço que se busque: o SVG da figura não é entregue.
- O `.md`/`.zip` do editor, o PDF e a exportação do workspace seguem como antes.

## Markdown no documento

O caminho de volta: `Engine.ApplyMarkdown` (`internal/dsl/document.go`, com o código de `web/src/agent/`) recebe os
registros do documento e o Markdown inteiro de um agente, e devolve a mudança que leva um ao outro, o documento junto num
registro só e os avisos do que foi convertido. Quem o usa é a ferramenta `update_document` do MCP e
`PUT /api/v1/scenes/{id}/document` ([API](api.md#gravar-o-documento-update_document)). Para mudar só trechos,
`edit_document` e `POST …/document/edits` ([API](api.md#trocar-trechos-do-documento-edit_document)) trocam os trechos no
Markdown da leitura e juntam o texto que resulta ao documento, numa conversão só (`Engine.EditDocument`): o
documento é aberto uma vez, lido, mudado e lido de novo.

A junção da troca de trechos compara o texto novo com a leitura em todos os níveis (`strict`, em
`web/src/agent/mergeDocument.ts`): o bloco, o item, a linha e a célula que voltaram como foram lidos não são escritos de
novo, com os atributos deles, mesmo que o Markdown não os devolva iguais. Para isso cada bloco gravado tem de ser lido
como um bloco, e cada filho dele como um filho, do mesmo tipo e com as mesmas letras; as listas do mesmo tipo que estão
juntas repartem os itens da lista lida. Ao parear itens e linhas, o que voltou como era vale mais que o parecido, também
quando não tem texto. Dentro do bloco do trecho, só muda o que cada troca mudou (`web/src/agent/mergeText.ts`): a
leitura e o texto novo dizem o que mudou, e o gravado e a leitura dizem onde isso está, sem contar a formatação. Assim o
que está entre duas trocas, o espaço nas pontas e o que uma pessoa digita ali ficam. A junção sabe também onde cada
coisa está no Markdown (`web/src/agent/quoted.ts`): cada letra, quebra de linha, figura e bloco vazio, da leitura e do
texto novo, e para onde vai o que nenhum `old` cita. Com isso, o que nenhum `old` cita não sai nem é escrito de novo, em
nenhum nível: o bloco gravado é pareado com o bloco novo em que o texto não citado dele está, e de um texto repetido só
muda a cópia citada. A troca que parte, junta ou muda o tipo de um bloco sem citar o texto que sai ou muda de bloco é
recusada, e também a que muda a formatação de um texto que ela não cita. Onde o trecho trocado encosta num bloco que a
leitura junta, reparte ou muda de tipo, não se sabe o que a troca não tocou, e ela é recusada (`NotKept`, 422) sem
gravar. Também é recusada quando não há leitura com que comparar (abaixo), quando há blocos ou itens iguais demais entre
as trocas para saber quais mudaram, quando a troca põe uma quebra de linha no meio de um texto ou tira a que está entre
dois (no Yjs, o texto de cada lado da quebra é um só) e quando o parágrafo ou o código é grande demais para comparar. A
gravação do texto inteiro, abaixo, não recusa: escreve de novo, e nem sempre avisa.

Um token sem o escopo `read` passa por `Engine.ApplyMarkdownUnread`: a junção é a mesma, e a recusa por tamanho sai só
do Markdown ou só do gravado. O gravado é aberto uma vez só: a conta dele é feita no documento aberto
(`web/src/agent/emptied.ts`). Quando o que fica e o que entra não cabem juntos, tudo o que havia sai e o texto entra
inteiro, no mesmo documento ([API](api.md#gravar-o-documento-update_document)).

O que mudou se acha comparando o Markdown novo com a leitura do documento gravado. O bloco que voltou como a leitura o
escreveu continua sendo o mesmo conteúdo, e o que uma pessoa digita nele ao mesmo tempo é preservado; dentro de uma lista
ou tabela que mudou, vale para os itens e as linhas iguais. Devolver a própria leitura não gera mudança nenhuma, mesmo com
algo que ela não mostra (uma célula que junta colunas, um parágrafo vazio) ou escreve torto (abaixo). Duas listas do mesmo
tipo, juntas ou com uma linha vazia entre elas, são lidas como uma e continuam duas; o item novo fica na lista do item
anterior. Com outro conteúdo no meio, tirá-lo e mandar uma lista só junta as duas. Dentro de uma lista, citação ou tabela
que mudou, o item, o parágrafo ou a célula que o Markdown não devolve igual é escrito de novo como foi lido: o espaço no
começo ou no fim do texto some, sem aviso, e o que alguém digitava ali pode se perder. É o que `edit_document` não faz. O
que mais não é preservado na gravação do texto inteiro, com um aviso em `warnings`:

- **Bloco trocado de lugar:** é apagado e escrito de novo, e o que alguém digitava nele se perde.
- **Bloco mudado com algo que o Markdown não mostra:** perde esse algo, com aviso.
- **Bloco mudado que a leitura escreve torto:** fica como a leitura o escreveu, e o que alguém digitava nele pode se perder.
  Vale também para o vizinho que a leitura junta a ele.
- **Bloco que a leitura escreve torto e que aparece repetido, igual, no documento:** pode ser reescrito mesmo sem mudar.
- **Documento cuja leitura passa de 200.000 caracteres:** ela não caberia de volta inteira. Os blocos mantidos se comparam
  com o que está gravado, e não com a leitura; os que ela não representa bem são reescritos. Na troca de trechos
  (`edit_document`), a chamada é recusada: com 413 enquanto o texto que resulta passa de 100.000 bytes, e com 422 quando
  as trocas o deixam caber. A leitura que não se converte de volta também dá 422 na troca.

Casos em que a leitura escreve algo que, lido de novo, dá em outra coisa:

- duas quebras de linha seguidas num parágrafo começam outro;
- texto que começa com espaço logo depois de uma lista entra no último item dela;
- formatações diferentes encostadas uma na outra (um trecho em negrito seguido de um em itálico e riscado, por
  exemplo) ainda podem voltar com asteriscos ou tis à mostra;
- `=`, `==` ou `--` sozinhos numa linha, depois de uma quebra de linha, fazem da linha de cima um título;
- item de lista com espaço no começo do texto, ou vazio, seguido de sublista, parágrafo, tabela ou código: o que vem depois
  sai do item.

Para voltarem iguais, a leitura escreve algumas coisas de outro jeito: o `#` no fim de um título sai como `\#`; o
negrito, o itálico e o riscado que o Markdown não abriria ou fecharia (`a**(x)**b`) saem como `<strong>`, `<em>` e
`<del>`; dentro de um item, a régua logo depois de um texto sai como `***`, e há uma linha vazia entre duas citações.

| No Markdown | No documento |
| --- | --- |
| Título 1 a 4 | o mesmo título |
| Título 5 e 6 | título 4, com aviso |
| Título sem texto | nada |
| Negrito, itálico, riscado, `código` | a mesma formatação |
| Negrito, itálico ou riscado em volta de código | o código, sem a outra marca, com aviso |
| Link em volta de código | o link, sem a marca de código, com aviso |
| Link `http`, `https`, `ftp`, `ftps`, `mailto`, `tel`, `callto`, `sms`, `cid`, `xmpp`, ou relativo | link; o título do link (`"…"`) sai |
| Link com outro esquema (`javascript:`, `data:`, `file:`…), também disfarçado com maiúsculas, espaço, entidade ou código de URL | texto, como foi escrito, com aviso |
| Endereço solto no texto, sem `<…>` | texto |
| Lista com marcador ou numerada | a mesma lista; num texto novo, duas do mesmo tipo, uma logo depois da outra, viram uma |
| Lista numerada dentro de um item, logo depois do texto dele | começa em 1 |
| Lista de tarefas (`- [ ]`, `- [x]`) | lista comum, com `[ ]` ou `[x]` no texto |
| Citação, régua, bloco de código | os mesmos; o bloco de código guarda só a linguagem, e o recuado vira cercado |
| Tabela | tabela, com o alinhamento das colunas |
| `<br>` numa célula de tabela | quebra de linha (é como a leitura a escreve) |
| `<strong>`, `<em>` e `<del>`, sem atributos e com par | negrito, itálico e riscado (a leitura os escreve quando o delimitador não serve) |
| Qualquer outro HTML | texto, nunca marcação, com aviso |
| Imagem `draw:figura/…` | figura, com os mesmos ids; no meio de um parágrafo, ela o divide em dois |
| Imagem de fora | link com o texto alternativo (ou o endereço, sem ele), com aviso |
| Quebra de linha simples | espaço |
| Quebra forçada (`\` ou dois espaços no fim da linha) | quebra de linha; num título, espaço |

A chamada inteira é recusada, com o motivo e sem conversão pela metade, quando:

- o Markdown passa de 100.000 bytes ou não é UTF-8;
- há mais de 20 listas e citações, uma dentro da outra;
- há mais de 12.000 partes: cada bloco, item, linha de tabela, quebra e trecho com a mesma formatação conta um; cada célula, link e figura, dois. É
  uma tabela de cerca de 4.000 células com texto, ou 6.000 parágrafos;
- uma imagem `draw:` está fora do formato da leitura (`ids=` vazio é aceito: é como a leitura escreve a figura sem id válido);
- o documento passaria de 1 MiB, ou o Markdown dele passaria de 4 MiB: ninguém conseguiria lê-lo de volta por aqui;
- o documento gravado passa de 1 MiB, ou nenhum registro dele pode ser lido.

## Como é guardado

A tabela `scene_doc_updates` (migração `0004_documents.sql`, aplicada na subida) é um registro que só
cresce, com as mudanças em binário. O servidor não as interpreta. Quem abre, podendo editar, um documento com 100
registros ou mais os troca por um só, equivalente. A gravação de um agente faz o mesmo ao chegar a 100 registros ou a 768 KiB
somados, já contando o dela, porque ninguém precisa abrir o editor; com um registro estragado no meio, nenhum dos dois junta. O limite é 16 MiB por documento. Uma imagem
anterior ignora a tabela.

| Rota (em `/api/scenes/{id}` e `/api/public/s/{token}`) | Acesso | O que faz |
| --- | --- | --- |
| `GET /document` | leitura | `{updates, last}`, com cada mudança em base64 |
| `POST /document` | edição | soma uma mudança (corpo binário) |
| `PUT /document?last=N` | edição | troca os registros até `N` por um; 409 se alguém já trocou |

Ao vivo, as mudanças vão pelo mesmo socket do canvas, em `doc`, `doc-cursor` (só de quem edita) e
`doc-sync` (pede o que falta). Quando é um agente que grava, o servidor manda `{"t":"document"}` a quem está no desenho, sem
conteúdo nenhum: o editor que tem o documento aberto busca o registro pela rota de leitura e o junta com o que está na tela.

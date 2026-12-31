# Outros formatos

O formato nativo é o [`.draw`](formato-draw.md). Aqui está o que entra e o que sai além dele.

## Importar

Pelo botão **Importar** do workspace ou por **Abrir arquivo…** no editor. O tipo é reconhecido pelo conteúdo.

| Entra | Detalhe |
|---|---|
| draw.io (`.drawio`, `.xml`) | XML cru, `<diagram>` ou arquivo inteiro em deflate+base64 |
| PNG ou SVG exportado pelo draw.io com o diagrama | o `mxfile` embutido; a imagem em si é ignorada |
| PlantUML (`.puml`, `.plantuml`, `.pu`) | componentes, classes, casos de uso e implantação, com layout automático; e sequência, que vira o [diagrama de sequência](dsl.md#diagrama-de-sequencia) |

No draw.io, as posições são as do arquivo. No workspace cada página vira um desenho; no editor abre só a primeira.

O que não entra como está é avisado na tela:

- Forma que o canvas não tem (bibliotecas AWS, BPMN, tabelas etc.) vira retângulo com o mesmo nome.
- Imagem que aponta para um endereço vira retângulo: nada é buscado fora do arquivo.
- Item oculto, ou dentro de grupo recolhido, não entra e não volta na exportação.

Negrito, itálico, sombra e degradê não aparecem no desenho.

No PlantUML, atividade e estado são recusados, e o corpo de uma classe (atributos e métodos) não vai para o
desenho.

**Sequência (PlantUML e Mermaid `sequenceDiagram`).** Entra o básico: participantes (`participant`, `actor`, `database`,
`queue`… com `as`), mensagens (`->`, `-->`, `->>`, `<-`) e autochamada, na ordem em que aparecem; `-->` e `-->>` viram
resposta tracejada. Duas mensagens iguais seguem sendo duas. O que não entra é avisado, uma linha por item, e não impede o
resto: título, `autonumber`, ativações (`activate`, `+`/`-`), notas, separadores e os blocos `alt`, `opt`, `loop`, `par`…
(as mensagens de dentro entram, na ordem), e a mensagem de ou para fora do diagrama (`[->`). O PlantUML é lido como
sequência quando traz uma palavra que só existe nela (`participant`, `autonumber`, `activate`, `alt`, `loop`…) ou quando só
tem mensagens entre nomes simples (`Alice -> Bob : oi`); com colchetes, parênteses, classes ou pacotes, segue lido como
componentes. O que não é lido volta com a linha. O mesmo texto pode ser colado em **Novo desenho → Colar código**, no painel de código e na
[API](api.md); dali em diante o código é o da [linguagem do Draw](dsl.md). Vale o teto dela: 20.000 caracteres.

**Entidade-relação (Mermaid `erDiagram`).** Entra o básico, como [tabela](dsl.md#tabela): entidades, campos com `PK` e `FK`, e relações com
cardinalidade. `UK`, o comentário do campo e a linha que não se lê saem com aviso.

### Arquivo de fora

| Limite (draw.io) | Valor |
|---|---|
| Arquivo | 32 MiB |
| Tudo que sai da descompressão | 32 MiB |
| Páginas | 100 |
| Células por página | 10.000 |
| Aninhamento do XML | 64 níveis |
| Coordenada | até 10.000.000, finita |
| Texto de uma célula | 20.000 caracteres |

DTD e entidades próprias são recusadas.

## Exportar

No menu do desenho (workspace, **Exportar…**) ou no menu do editor.

- **draw.io:** XML sem compactar, uma página. A exportação não é uma cópia fiel: ver
  [O que pode se perder no `.drawio`](#o-que-pode-se-perder-no-drawio).
- **Visio (`.vsdx`):** uma página com formas, textos, imagens PNG, JPEG e GIF e setas presas às formas. Imagem de outro
  tipo (SVG, WebP) não vai.

### O que pode se perder no `.drawio`

**Na exportação para `.drawio`, qualquer mudança feita aqui pode não chegar ao arquivo. Tudo o que o arquivo de origem
tinha pode sumir ou mudar, mesmo sem mudança sua. E o desenho reaberto aqui pode voltar diferente.** Guarde o arquivo
original e confira o exportado no draw.io.

A lista abaixo é o que já se viu ([#554](https://github.com/renatobardi/oute-draw/issues/554)). Ela não é completa: o
que não está nela também pode se perder.

**Mudança feita aqui que pode não chegar:**

- no texto: a cor, o tamanho, a letra (sem serifa, de código ou desenhada à mão), o alinhamento nos dois sentidos e
  soltar o nome da forma;
- no traço e no fundo: a cor do fundo, tirar o fundo, a espessura, voltar ao traço contínuo, o preenchimento hachurado
  ou cruzado e o traço de rascunho;
- na forma: girar, inverter na horizontal ou na vertical, os cantos redondos ou retos e a seta curva;
- a opacidade;
- pôr e tirar o link, agrupar, desfazer o grupo do arquivo, travar e pôr dentro de um quadro;
- na imagem: espelhar, recortar e os cantos;
- numa peça de vários traços, como o ator e o cilindro: mudar a cor, apagar ou mover um traço ou o nome sozinho.

**Do arquivo de origem, pode sumir ou mudar:**

- a formatação de um trecho do texto, as margens do texto, os pontos de ligação da seta e os outros rótulos da seta;
- um dado da célula com acento, cedilha ou dois-pontos no nome, como `Responsável`, mesmo sem mudança sua
  ([#645](https://github.com/renatobardi/oute-draw/issues/645));
- numa cópia colada, o estilo e os dados que só o arquivo tinha, e mudar o nome da cópia pode mudar o da original
  ([#643](https://github.com/renatobardi/oute-draw/issues/643)).

**Reaberto aqui, pode voltar diferente:**

- no texto: os espaços seguidos, os do começo e do fim da linha e as linhas em branco;
- a letra desenhada à mão, o alinhamento e o tamanho menor que 4 ou maior que 200, que pode voltar como 4 ou 200;
- o giro, o link, a opacidade, a trava, o preenchimento hachurado e o traço de rascunho;
- a ponta de seta "Um", que pode voltar como "Barra".

**Na tela, o texto pode ficar diferente:**

- o draw.io usa a fonte dele: o texto pode passar dos lados da caixa, e o de largura fixa pode quebrar em outro ponto;
- reaberto aqui, o texto de largura fixa é quebrado de novo, com a fonte do editor, e pode mudar de linhas;
- o texto solto pode ficar em outro ponto da caixa, e um `.drawio` exportado antes da #554 pode sair com o texto no
  alto.

### Imagem (PNG, SVG e PDF)

**Menu → Exportar imagem…**, no editor. O arquivo leva só o recorte das fontes com os caracteres usados no desenho (a
Inter do rodapé vai inteira). O recorte é feito num worker do navegador, com a biblioteca de canvas na versão 0.18.1.

- **Prazo de 1 s da biblioteca:** se o worker não responde em 1 s (máquina ou celular carregado; ele carrega cerca de
  1,8 MB ao subir), a biblioteca faz o recorte na própria página e escreve no console `Failed to use workers for
  subsetting … Active worker did not respond for 1000ms!`. O arquivo sai igual; a tela pode parar por um instante.
- O worker carrega só pedaços da biblioteca. Até a [#492](https://github.com/renatobardi/oute-draw/issues/492) o
  empacotador o fazia carregar o app inteiro: ele morria ao subir (`document` não existe num worker) e o recorte ia
  sempre para a página. `web/worker-chunks.mjs` separa os pedaços e o build falha se o app voltar a entrar neles.
- Conferência no navegador: `scripts/browser-check/exportar-imagem.mjs`.

### Fluxo animado

Pontos andam pelas setas, na ordem do fluxo ([#385](https://github.com/renatobardi/oute-draw/issues/385)). A animação é calculada
das setas a cada vez: nada dela fica no desenho, no histórico nem na conexão ao vivo.

- **No editor:** Menu ou botão direito → **Ligar o fluxo animado**. **Pulso a partir daqui** (botão direito num nó) percorre todo o
  caminho adiante dele, uma vez. **Na apresentação**, os dois botões ao lado do laser: o fluxo do slide e o pulso, que sai do nó
  clicado.
- **Ordem:** uma seta corre quando todos os caminhos até o nó de onde ela sai já chegaram. A que fecha um ciclo corre uma vez por volta.
  O pulso segue por onde chega primeiro e nunca repete uma seta. Numa sequência, as mensagens correm uma por vez, na ordem do código.
  Seta feita à mão conta pelas formas em que está presa; ponta solta é um nó só dela.
- **Exportar SVG** com **Fluxo animado** ligado, ou a [incorporação](#incorporar-como-imagem) com `?animated=1`: marcação declarativa
  (SMIL), sem script e sem endereço de fora. Visto e em movimento num `<img>` no Chromium, no Firefox e no WebKit. PNG, PDF e PPTX saem
  sempre parados.
- **Menos movimento:** com a preferência do sistema, nada se move no app. No SVG, uma regra `prefers-reduced-motion` esconde os pontos;
  o HTML copiado da incorporação animada traz também a imagem parada, para o navegador que não leva a preferência até a imagem.
- **Teto:** 1.000 setas e 10 mil pontos de seta. Acima disso a tela avisa e a imagem sai parada.
- **Peso da imagem:** num `<img>`, o navegador repinta o SVG inteiro a cada quadro. Um desenho que custa caro repintar (muitos
  preenchimentos grandes um sobre o outro, translúcidos ou recortados, letras ou emoji enormes, milhares de letras diferentes, contorno
  pontilhado longo, setas que cruzam a imagem dezenas de vezes, mais de uns 10 mil pontos de traço ou 5 mil elementos) sai parado, no arquivo e na incorporação. A conta está em `tooHeavy` (`motion.go` e `weight.ts`).
  No editor não há esse limite: a camada é outra, e nada do desenho é repintado.
- **Onde está:** `web/src/motion/` e `internal/render/motion.go`; os dois conferem a ordem com os mesmos casos
  (`internal/render/testdata/ordem-do-fluxo.json`). No navegador: `scripts/browser-check/fluxo-animado*.mjs`.

## Incorporar como imagem

Em **Compartilhar → Incorporar como imagem**, um editor cria um token e copia o trecho em Markdown ou HTML. O endereço
é `/api/public/s/<token>/embed.svg`.

- **Quem tem o endereço vê o desenho sem login**, sempre na versão atual.
- **`?animated=1`** pede a imagem com o [fluxo animado](#fluxo-animado). Vale só escrito assim, uma vez; qualquer outro valor, ou nenhum,
  entrega a imagem parada. Os limites são os mesmos, somando as duas.
- O token só entrega a imagem: não abre o editor, o documento, os comentários nem os arquivos.
- **Revogar** vale no próximo pedido. Desenho na lixeira deixa de ser servido. Uma cópia que outro site já tenha
  guardado não é alcançada.
- Até 20 tokens por desenho (10 no plano `free`); 120 pedidos por minuto por token; desenho de até 8 MiB de elementos.
- A imagem é um SVG desenhado no servidor: formas limpas, sem o traço de esboço.

Quem baixa a imagem tem o código dela, então ela leva o que o editor mostra:

- Elemento com opacidade 0 e o que o slide esconde ficam de fora. Desenho à mão que passa da borda do slide também
  fica de fora.
- **Texto na borda do slide:** a largura de cada linha é medida com as fontes do app (Inter, a manuscrita e a
  monoespaçada; a tabela está em `internal/render/fontmetrics.go`, gerada por `scripts/gen_fontmetrics.py`). A linha que
  termina dentro da borda sai inteira. Na que passa, saem só os caracteres que ficam dentro; o resto não vai para o
  arquivo. Linha acima ou abaixo do slide sai por inteiro. Linha com caractere que as fontes do app não têm (por
  exemplo CJK) não é cortada por caractere: sai inteira, se cabe com a largura máxima que ele poderia ter, ou não sai.
  Texto girado sai inteiro ou não sai. O texto é desenhado sem kerning nem ligaduras, para que a largura medida seja a
  do desenho **num leitor que tenha a fonte medida**: a imagem não embute fontes e pede `Inter`, `Patrick Hand` e
  `ui-monospace` (não a Cascadia), então a linha pode passar da borda na tela de quem não as tem. O corte é no arquivo,
  e o que foi cortado não volta. O editor desenha com kerning, que em Inter alarga algumas linhas (`WWWWWWWWWW` mede
  10,07 em ems com kerning e 9,85 sem): nelas o servidor pode manter um caractere que o editor esconde. Texto mais
  longo que 1 MiB no total, dentro de slides, não é medido e sai da imagem.
- **Imagem recortada, imagem que passa da borda do slide, SVG, BMP, AVIF, ícone e animação em WebP viram um retângulo
  vazio.**
- PNG, GIF e WebP são redesenhados como PNG, só com os pixels: sem comentários, EXIF, miniatura nem outros dados
  do arquivo. A rotação do EXIF é aplicada e a cor do perfil do arquivo é convertida para sRGB. GIF e PNG animados
  saem parados no primeiro quadro.
- **JPEG continua JPEG**, mas é decodificado e escrito de novo, com qualidade 90, pelo codificador do próprio
  servidor (em PNG a resposta ficava de 5 a 6 vezes maior nas medições da #152). Nenhum byte do arquivo vai junto:
  tabelas, comentário, EXIF, miniatura, blocos de fabricante e o que vem depois do fim da imagem ficam de fora, e
  uma tabela bem formada que a varredura não usa não leva dado. Como é uma segunda compressão com perda, os pixels
  ficam próximos dos do arquivo, não iguais: no Firefox 140 a diferença por canal chegou a 6 numa foto gerada,
  18 numa foto real que já era 4:2:0 e 75 numa foto real 4:4:4 (o codificador do servidor sempre escreve 4:2:0, e a
  cor perde nitidez nas bordas), acima dos 2 que a #152 pedia; `scripts/browser-check/run.sh jpeg-colour` repete a medição. Decisão do Bardi na #152 (opção 1 da auditoria do #160). A rotação do
  EXIF vai como matriz no SVG. JPEG com perfil de cor que muda as cores (o Display P3 do iPhone, por exemplo),
  que o decodificador recusa (aritmético, sem fim, mais de 8 bits) ou que não sai em cinza, YCbCr ou RGB (CMYK)
  volta ao caminho do PNG, ou não sai.
- Imagem com mais de 12,5 milhões de pixels (12 × 2²⁰) vira um retângulo vazio.
- **O que está coberto por outra forma continua no código da imagem.** Para esconder um dado, apague o elemento.
- Desenho cuja imagem passaria de 32 MiB, 200 mil pontos, 20 mil linhas de texto ou 1 MiB de texto é recusado.
  O mesmo vale para mais de 25 milhões de pixels (24 × 2²⁰) de imagem ou mais de 64 imagens.
- Uma versão do desenho é desenhada uma vez e a imagem pronta é reaproveitada. Se desenhar levar mais de 8 s, a
  resposta é `503`.

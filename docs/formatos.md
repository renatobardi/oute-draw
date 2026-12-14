# Outros formatos

O formato nativo é o [`.draw`](formato-draw.md). Aqui está o que entra e o que sai além dele.

## Importar

Pelo botão **Importar** do workspace ou por **Abrir arquivo…** no editor. O tipo é reconhecido pelo conteúdo.

| Entra | Detalhe |
|---|---|
| draw.io (`.drawio`, `.xml`) | XML cru, `<diagram>` ou arquivo inteiro em deflate+base64 |
| PNG ou SVG exportado pelo draw.io com o diagrama | o `mxfile` embutido; a imagem em si é ignorada |
| PlantUML (`.puml`, `.plantuml`, `.pu`) | componentes, classes, casos de uso e implantação, com layout automático |

No draw.io, as posições são as do arquivo. No workspace cada página vira um desenho; no editor abre só a primeira.

O que não entra como está é avisado na tela:

- Forma que o canvas não tem (bibliotecas AWS, BPMN, tabelas etc.) vira retângulo com o mesmo nome.
- Imagem que aponta para um endereço vira retângulo: nada é buscado fora do arquivo.
- Item oculto, ou dentro de grupo recolhido, não entra e não volta na exportação.

Negrito, itálico, sombra e degradê não aparecem no desenho.

No PlantUML, sequência, atividade e estado são recusados, e o corpo de uma classe (atributos e métodos) não vai para o
desenho. O mesmo texto pode ser colado em **Novo desenho → Colar código**, no painel de código e na
[API](api.md); dali em diante o código é o da [linguagem do Draw](dsl.md). Vale o teto dela: 20.000 caracteres.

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

- **draw.io:** XML sem compactar, uma página. O que veio de um `.drawio` e não foi mexido sai como entrou (estilo,
  texto formatado, camadas, grupos e traçado das setas). O que foi mudado aqui sai com o valor novo.
- **Visio (`.vsdx`):** uma página com formas, textos, imagens PNG, JPEG e GIF e setas presas às formas. Imagem de outro
  tipo (SVG, WebP) não vai.

## Incorporar como imagem

Em **Compartilhar → Incorporar como imagem**, um editor cria um token e copia o trecho em Markdown ou HTML. O endereço
é `/api/public/s/<token>/embed.svg`.

- **Quem tem o endereço vê o desenho sem login**, sempre na versão atual.
- O token só entrega a imagem: não abre o editor, o documento, os comentários nem os arquivos.
- **Revogar** vale no próximo pedido. Desenho na lixeira deixa de ser servido. Uma cópia que outro site já tenha
  guardado não é alcançada.
- Até 20 tokens por desenho; 120 pedidos por minuto por token; desenho de até 8 MiB de elementos.
- A imagem é o SVG do servidor, o mesmo da exportação pela [API](api.md): formas limpas, sem o traço de esboço.

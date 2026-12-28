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
numa gravação futura:

```
![legenda](draw:figura/slide?ids=ID)
![legenda](draw:figura/selection?ids=ID1,ID2)
```

- `slide` ou `selection` diz o tipo de figura; `ids` são os ids do canvas, separados por vírgula, só com letras sem
  acento, dígitos, `_` e `-` (um id fora disso fica de fora, com aviso).
- A legenda vem numa linha só, com ``\ [ ] ( ) < > ` * _ ~ &`` protegidos por `\`. Sem legenda, fica vazia: `![](draw:…)`.
- Não é um endereço que se busque: o SVG da figura não é entregue.
- O `.md`/`.zip` do editor, o PDF e a exportação do workspace seguem como antes.

## Como é guardado

A tabela `scene_doc_updates` (migração `0004_documents.sql`, aplicada na subida) é um registro que só
cresce, com as mudanças em binário. O servidor não as interpreta. Quem abre, podendo editar, um documento com 100
registros ou mais os troca por um só, equivalente. O limite é 16 MiB por documento. Uma imagem
anterior ignora a tabela.

| Rota (em `/api/scenes/{id}` e `/api/public/s/{token}`) | Acesso | O que faz |
| --- | --- | --- |
| `GET /document` | leitura | `{updates, last}`, com cada mudança em base64 |
| `POST /document` | edição | soma uma mudança (corpo binário) |
| `PUT /document?last=N` | edição | troca os registros até `N` por um; 409 se alguém já trocou |

Ao vivo, as mudanças vão pelo mesmo socket do canvas, em `doc`, `doc-cursor` (só de quem edita) e
`doc-sync` (pede o que falta).

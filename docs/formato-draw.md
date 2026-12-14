# Formato `.draw`

JSON em texto, versionado. É o formato nativo do Draw; o `.excalidraw` continua abrindo e salvando.

```json
{
  "type": "oute-draw",
  "version": 1,
  "elements": [],
  "appState": {},
  "slides": [],
  "files": {}
}
```

- `elements`: cada um tem `id`, `kind`, posição e tamanho no topo, `role` (papel), `groups` (do grupo mais
  interno para o mais externo), `slideId` (slide que o contém) e as seções `style`, `text`, `connection`,
  `path` e `image`. Um slide é um elemento com `kind: "slide"`.
- `slides`: ids dos slides na ordem da apresentação. Cada slide repete a posição em `slideIndex`, que a API
  usa quando recebe os elementos do `.draw` como estão no arquivo.
- `files`: imagens embutidas, como data URL em base64.
- `custom` e `ext`: o que o modelo não nomeia, guardado para a volta ao `.excalidraw` ser exata.

O modelo está em `internal/scene/model.go`. A conversão está em `internal/scene/adapter.go` (Go) e
`web/src/engine/draw.ts` (navegador); os dois são testados contra os mesmos arquivos de
`internal/scene/testdata`. O campo `diagram` do modelo Go ainda não é gravado pelo app: o estilo do diagrama feito por código vai nos metadados (`custom.dsl.doc.style`) de um dos elementos dele.

## Arquivo de fora

Os outros formatos que entram e os limites deles estão em [Outros formatos](formatos.md).

Um arquivo aberto é tratado como não confiável:

| Limite | Valor |
|---|---|
| Arquivo inteiro | 64 MiB |
| Elementos | 50.000 (também vale para a API) |
| Imagens | 1.000, cada data URL até 28 MiB, só tipos de imagem |
| Aninhamento do JSON | 64 níveis |

Nada é descompactado: conteúdo gzip, zip, PNG ou outro binário é recusado. O editor e o workspace abrem o
arquivo pelo mesmo leitor, no navegador. Quem chama a API direto passa só pelos limites dela (40 MiB de
JSON, 20 MiB por imagem, 50.000 elementos).

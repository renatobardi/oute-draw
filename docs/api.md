# API e MCP para agentes

Um agente cria, lê e muda desenhos pela API REST (`/api/v1/`) ou pelo servidor MCP (`/mcp`). As duas usam o mesmo
token e fazem quase as mesmas coisas: só a REST cria coleções, diz de quem é o token (`GET /api/v1/me`) e exporta em
`.draw` e `.excalidraw` (`?format=`), além de SVG e PNG. O diagrama é escrito na [linguagem de diagrama](dsl.md), e o layout é automático.

## Token

No workspace, **Tokens de API** → **Novo token**. O token aparece uma única vez. Vai em toda chamada:

```
Authorization: Bearer draw_…
```

| Escopo | Permite |
|---|---|
| `read` | Listar, ler o código, ler comentários e exportar |
| `write` | Criar desenhos e coleções, trocar o código. Aplicar diff e pedir a revisão exigem também `read` |
| `comment` | Comentar |

- **O token pertence a um workspace:** o de onde foi criado (`/w/<endereço>/tokens`). Ele só vê e só muda o que é desse
  workspace; o id de um desenho de outro responde `404`, como um que não existe. O endereço da API é o mesmo para
  todos: quem diz o workspace é o token. Para agir em dois workspaces, crie um token em cada um.
- O token age em nome da pessoa e nunca passa do papel **atual** dela: se ela virar leitora, `write` deixa de valer.
- Vale de 1 a 365 dias (90 por padrão). Cada pessoa tem até 20 tokens ativos em cada workspace.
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

## MCP

Transporte *streamable HTTP*, sem sessão. No Claude Code:

```sh
claude mcp add --transport http draw https://draw.oute.pro/mcp --header "Authorization: Bearer $DRAW_TOKEN"
```

| Ferramenta | Escopo | O que faz |
|---|---|---|
| `list_scenes`, `list_collections` | `read` | Lista |
| `get_scene` | `read` | Título, versão e código |
| `export_image` | `read` | A imagem do desenho. Com `format: "png"`, a imagem em si, para o agente que vê imagens conferir o que fez (`width` de 64 a 2400, 1200 por padrão, até 2 MiB). Sem `format`, o texto de um SVG, até 512 KiB |
| `list_comments` | `read` | Comentários |
| `create_scene` | `write` | Cria a partir de código |
| `apply_diff` | `write` e `read` | Troca trechos do código |
| `update_scene` | `write` | Troca o código inteiro |
| `review_scene` | `write` e `read` | Revisa arquitetura e segurança e deixa os achados como comentários nos nós; gasta crédito de IA da pessoa dona do token (na REST, `POST /api/v1/scenes/{id}/review`) |
| `add_comment` | `comment` | Comenta, preso a um nó se quiser |

O agente só vê as ferramentas que o token permite. A linguagem vai explicada nas instruções do servidor.

## REST

A descrição completa é o OpenAPI em `GET /api/v1/openapi.json` (também pede token) ou, no repositório,
`internal/server/openapi.json`.

```sh
curl -sS https://draw.oute.pro/api/v1/scenes -H "Authorization: Bearer $DRAW_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title": "Arquitetura", "code": "web \"Site\"\napi \"API\"\nweb > api : HTTPS"}'
```

## Mudar um desenho

- O código novo substitui só o diagrama que veio de código. O que foi feito à mão fica como está.
- Num diff, cada trecho `old` tem que ocorrer **uma única vez** no código. Se uma troca falhar, nenhuma vale.
- Sem o escopo `read`, a resposta de uma mudança não traz `code`.
- Mande a `version` que você leu para ser avisado (409) se alguém mudou o desenho no meio. Sem ela, a mudança é
  refeita sobre o que foi salvo (até 3 tentativas; depois, 409).
- Código com erro responde 422 com linha e coluna, e nada é gravado.
- Quem está com o desenho aberto vê a mudança ao vivo.
- A miniatura do workspace só muda quando alguém abre o desenho no editor.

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

A exportação em SVG é simplificada: formas limpas (sem o traço de esboço), preenchimento sólido e as fontes de quem
abre. Desenhos na lixeira não aparecem para agentes, e a API não apaga nada.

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

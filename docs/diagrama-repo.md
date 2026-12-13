# Diagrama do repo

O diagrama do repositório acompanha o código: a cada mudança nos arquivos monitorados, o
workflow gera o código do diagrama e o grava num desenho do Draw pela [API](api.md). Gera-se a
partir de três fontes:

- **docker compose**: cada serviço vira um nó; `depends_on` e `links` viram conexões.
- **Terraform** (`*.tf`): cada `resource` e `module` vira um nó; uma referência a outro bloco
  (`tipo.nome`, `tipo.nome[0]`, `module.nome`, com ou sem atributo) vira uma conexão.
- **Go**: cada pacote interno de um módulo (cada `go.mod` monitorado) vira um nó; um `import` entre
  pacotes do mesmo módulo vira uma conexão. Só lê os imports; não compila o código do repo.

## Configuração: `diagrama.yml`

Na raiz do repo:

```yaml
titulo: oute-draw
desenho: 0b7f3c2e-1a2b-4c5d-8e9f-000000000000
monitorados:
  - deploy/compose.yaml
  - "**/*.tf"
  - go.mod
  - "**/*.go"
  - diagrama.yml
```

- `titulo`: nome base dos desenhos de PR (`<titulo> · PR #n antes` e `… depois`).
- `desenho`: **id do desenho do repo** no Draw. A main atualiza esse desenho a cada merge. Sem o
  campo, a main não publica (o job falha e avisa).
- `monitorados`: caminhos, com `**/` para qualquer pasta. Só o que casa entra no diagrama. Um
  `go.mod` monitorado liga a fonte Go daquele módulo.

O workflow dispara nos mesmos caminhos. Eles ficam em dois lugares (`diagrama.yml` e o `paths` do
workflow); o teste `internal/repodiagram/workflow_test.go` confere que são iguais.

### Como obter o id do desenho

1. No Draw, crie (ou escolha) o desenho que representa o repo, e abra-o.
2. O id é o trecho depois de `/scene/` na URL: `https://draw.oute.pro/scene/<id>`.
3. Ponha esse id em `desenho:` no `diagrama.yml` da main, por PR.

Quem não tem o id pode achá-lo pela API: `GET /api/v1/scenes?q=<nome>` lista os desenhos com o
campo `id` (ver [API](api.md)).

## Workflow

O arquivo é `docs/ci/diagrama.yml`. Para ligar, copie para `.github/workflows/diagrama.yml`. Ele
tem quatro partes:

- **`gerar`** (sem segredo): checa o commit, compila a ferramenta e gera o código. Em PR, a
  ferramenta sai da base do PR quando ela já tem `cmd/repo-diagram`; o PR que traz a ferramenta
  pela primeira vez usa o próprio commit. O "antes" é gerado da base de `git merge-base`, não da
  ponta da `main`.
- **`publicar-pr`** (com segredo): em PR do próprio repo, publica os desenhos `antes` e `depois`
  e comenta no PR com os links e a diferença. Um desenho de PR só é trocado se o dono for o usuário
  do token; caso contrário é criado um novo. Nunca troca desenho de outra pessoa.
- **`publicar-main`** (com segredo): no push na `main` e em execução manual (`workflow_dispatch`),
  troca o código no desenho de `desenho:` em `diagrama.yml`.
- O workflow **não é check obrigatório**: a branch `main` não tem proteção de check.

Os jobs que recebem o segredo não executam código do PR: leem só os arquivos gerados em `gerar`.

### Segredo e variável do repo

| Nome | Tipo | Conteúdo |
|---|---|---|
| `DRAW_TOKEN` | segredo | token de API do Draw (**Tokens de API** no workspace), escopos `read` e `write`, de uma pessoa com papel de editor |
| `DRAW_URL` | variável (opcional) | origem do Draw; padrão `https://draw.oute.pro` |

O token age em nome da pessoa e vale de 1 a 365 dias. Quando vencer ou for revogado, o workflow
falha na publicação até um novo ser gravado no segredo.

### Limite de confiança

- **PR de fork:** não recebe o segredo, e os jobs que o usam ficam pulados. O workflow usa
  `pull_request` (não `pull_request_target`).
- **Quem pode editar o workflow lê o segredo.** Quem tem escopo `workflow` ou push que altere
  `.github/workflows/` pode mudar o job e imprimir o token. Esse limite não é coberto pelo código
  do repo; o que o reduz é restringir quem tem escrita e, se preciso, colocar o segredo num
  *Environment* com aprovação (recomendação do autor, não configurada).
- O token lê e escreve em **todos** os desenhos do workspace, não só nos da pessoa dona. Uma pessoa
  dedicada identifica a automação no histórico, mas não limita o alcance do token.

## Limites

- Este workflow publica o repo onde está: compila `./cmd/repo-diagram` do próprio repo. Para outro
  repo, copie `cmd/repo-diagram`, `internal/repodiagram` e o workflow, e troque `desenho` e
  `monitorados`. Não há um serviço central.
- Cada PR deixa até dois desenhos (`antes` e `depois`), e a API não apaga desenhos: a limpeza é
  manual.
- Um erro do Draw (ex.: código recusado) falha o job com a mensagem do servidor, por exemplo
  `HTTP 422: invalid diagram code`, e lista `problems` com linha e coluna no log.
- Sem nova tentativa: um 429 ou 503 do Draw falha o job, que pode ser rodado de novo.
- Terraform é lido por linha e contando chaves: um bloco com `{` ou `}` dentro de string pode sair
  errado.

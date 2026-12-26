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
monitorados:
  - deploy/compose.yaml
  - "**/*.tf"
  - go.mod
  - "**/*.go"
  - diagrama.yml
```

- `titulo`: nome base dos desenhos de PR (`<titulo> · PR #n antes` e `… depois`).
- O id do desenho do repo **não fica mais aqui**: vem da variável do repositório
  `DRAW_SCENE_ID` (veja "Ativação"). Um campo `desenho` que sobrar neste arquivo é ignorado pelo
  workflow.
- `monitorados`: caminhos, com `**/` para qualquer pasta. Só o que casa entra no diagrama. Um
  `go.mod` monitorado liga a fonte Go daquele módulo.

O workflow dispara nos mesmos caminhos. Eles ficam em três lugares: `diagrama.yml`,
`docs/ci/diagrama.yml` e `.github/workflows/diagrama.yml`. O teste `internal/repodiagram/workflow_test.go` confere os dois
primeiros; o terceiro se confere à mão (`diff docs/ci/diagrama.yml .github/workflows/diagrama.yml` não mostra nada).

## Ativação

O workflow já está ligado neste repo (`.github/workflows/diagrama.yml`). Para ligar em outro, ou refazer a
ativação, os passos são do Bardi, nesta ordem (cada um depende do anterior):

1. **O desenho da main.** Em draw.oute.pro, crie o desenho que representa o repo e abra-o. O id é
   o trecho depois de `/scene/` na URL (`https://draw.oute.pro/scene/<id>`). Em *Settings →
   Secrets and variables → Actions → Variables*, crie a variável `DRAW_SCENE_ID` com esse id.
   Enquanto ela estiver vazia, o job da main avisa (`::warning::`) e termina sem erro.
2. **O environment.** Em *Settings → Environments*, crie `diagrama` e marque o Bardi como
   **revisor obrigatório**. Os jobs `publicar-pr` e `publicar-main` esperam essa aprovação
   antes de receber o segredo.
3. **O token.** Em **Tokens de API** no workspace do Draw, crie um token com `read` e `write`, de
   uma pessoa com papel de editor, e guarde no cofre. Salve-o como segredo `DRAW_TOKEN`
   **do environment `diagrama`** (em *Environments → diagrama → Environment secrets*), não do repo.
4. **O workflow.** Copie `docs/ci/diagrama.yml` para `.github/workflows/diagrama.yml` pela
   interface web (o token das sessões não tem o escopo `workflow`). Mudou um, mude o outro: os dois ficam iguais.

Para conferir: um PR que muda `deploy/compose.yaml` ganha o comentário com o antes e o depois
depois da aprovação, e o merge dele atualiza o desenho de `DRAW_SCENE_ID` com outra aprovação.

## Workflow

O arquivo que roda é `.github/workflows/diagrama.yml`; `docs/ci/diagrama.yml` é a cópia que o teste confere,
igual a ele. Ele tem três jobs:

- **`gerar`** (sem segredo): checa o commit, compila a ferramenta e gera o código. Em PR, a
  ferramenta sai da base do PR quando ela já tem `cmd/repo-diagram`; o PR que traz a ferramenta
  pela primeira vez usa o próprio commit. O "antes" é gerado da base de `git merge-base`, não da
  ponta da `main`.
- **`publicar-pr`** (com segredo): em PR do próprio repo, publica os desenhos `antes` e `depois`
  e comenta no PR com os links e a diferença. **Reaproveita o par**: se já existe um desenho com o
  título `<titulo> · PR #n antes` (ou `depois`), atualiza o código; só cria quando não existe. Só
  vale o desenho cujo `ownerName` é igual ao `user.name` de `GET /api/v1/me` (o dono do token); o
  de outra pessoa com o mesmo título nunca é trocado (o job avisa e cria um novo).
- **`publicar-main`** (com segredo): no push na `main` e em execução manual (`workflow_dispatch`),
  troca o código no desenho de `DRAW_SCENE_ID`. Variável vazia: avisa e termina sem erro.

O workflow **não é check obrigatório**: a regra da branch `main` exige os testes, a imagem, o `govulncheck` e o
`npm audit`, e não este.

Toda chamada ao Draw (`curl`) tem limite de **30 s** (`DRAW_MAX_TIME` muda, só para teste). Um
`429` ou `503` ganha **uma** nova tentativa, depois de esperar o `Retry-After` (segundos, no
máximo 60; sem o cabeçalho, 5 s). Qualquer outro erro, ou o tempo esgotado, falha o job.

Os jobs que recebem o segredo não executam código do PR: leem só os arquivos gerados em `gerar`.

### Segredo e variável do repo

| Nome | Tipo | Conteúdo |
|---|---|---|
| `DRAW_TOKEN` | segredo **do environment `diagrama`** | token de API do Draw (**Tokens de API** no workspace), escopos `read` e `write`, de uma pessoa com papel de editor |
| `DRAW_SCENE_ID` | variável do repo | id do desenho da main (a parte depois de `/scene/`); vazia, nada é publicado |
| `DRAW_URL` | variável do repo (opcional) | origem do Draw; padrão `https://draw.oute.pro` |

O token age em nome da pessoa e vale de 1 a 365 dias. Quando vencer ou for revogado, o workflow
falha na publicação até um novo ser gravado no segredo.

### Limite de confiança

- **PR de fork:** não recebe o segredo, e todos os jobs ficam pulados. O workflow usa
  `pull_request` (não `pull_request_target`).
- **Quem pode editar o workflow lê o segredo.** Quem tem escopo `workflow` ou push que altere
  `.github/workflows/` pode mudar o job e imprimir o token. Esse limite não é coberto pelo código
  do repo. O que o reduz é o segredo estar num *Environment* com revisor obrigatório (decisão do
  Bardi em 2026-12-19, [#25](https://github.com/renatobardi/oute-draw/issues/25)): o job que o
  usa só roda com a aprovação. Vale depois do passo 2 de "Ativação".
- O token lê e escreve em **todos** os desenhos do workspace, não só nos da pessoa dona. Uma pessoa
  dedicada identifica a automação no histórico, mas não limita o alcance do token.

## Limites

- Este workflow publica o repo onde está: compila `./cmd/repo-diagram` do próprio repo. Para outro
  repo, copie `cmd/repo-diagram`, `internal/repodiagram` e o workflow, e troque a variável
  `DRAW_SCENE_ID` do repo (o id do desenho da main) e `monitorados`. Não há um serviço central.
- Cada PR deixa até dois desenhos (`antes` e `depois`), reaproveitados a cada push; a API não
  apaga desenhos, então a limpeza é manual.
- Um erro do Draw (ex.: código recusado) falha o job com a mensagem do servidor, por exemplo
  `HTTP 422: invalid diagram code`, e lista `problems` com linha e coluna no log.
- Só **uma** nova tentativa em 429 ou 503; se o Draw ainda recusar, o job falha e pode ser rodado
  de novo.
- Terraform é lido por linha e contando chaves: um bloco com `{` ou `}` dentro de string pode sair
  errado.

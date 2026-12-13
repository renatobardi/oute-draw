# Diagrama do repo

O diagrama do repositório acompanha o código: a cada mudança nos arquivos monitorados, o
workflow gera o código do diagrama e o grava no Draw pela [API](api.md). Gera-se a partir de três
fontes:

- **docker compose**: cada serviço vira um nó; `depends_on` e `links` viram conexões.
- **Terraform** (`*.tf`): cada `resource` e `module` vira um nó; uma referência `tipo.nome.atributo`
  (ou `module.nome.saída`) a outro bloco vira uma conexão.
- **Go**: cada pacote interno de um módulo (cada `go.mod` monitorado) vira um nó; um `import` entre
  pacotes do mesmo módulo vira uma conexão. Só lê os imports (não compila).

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

- `titulo`: o nome do desenho no Draw. O workflow troca o código do desenho com esse título (ou cria).
- `monitorados`: caminhos, com `**/` para qualquer pasta. Só o que casa entra no diagrama. Um
  `go.mod` monitorado liga a fonte Go daquele módulo.

O workflow dispara nos mesmos caminhos. Eles ficam em dois lugares (`diagrama.yml` e o `paths` do
workflow); o teste `internal/repodiagram/workflow_test.go` confere que são iguais.

## Workflow

O arquivo é `docs/ci/diagrama.yml`. Para ligar, copie para `.github/workflows/diagrama.yml`.

- **PR:** gera o diagrama da base e o do commit, publica os dois (`<titulo> · PR #n antes` e
  `… depois`) e comenta no PR com os links e a diferença do código. O comentário é trocado a cada
  push, não repetido.
- **Merge na main:** publica o código da main no desenho `<titulo>`.
- **Não é check obrigatório.** O workflow não está na proteção da branch.

### Segredo e variável do repo

| Nome | Tipo | Conteúdo |
|---|---|---|
| `DRAW_TOKEN` | segredo | token de API do Draw (**Tokens de API** no workspace), escopos `read` e `write`, de uma pessoa com papel de editor |
| `DRAW_URL` | variável (opcional) | origem do Draw; padrão `https://draw.oute.pro` |

O token age em nome da pessoa e vale de 1 a 365 dias. Quando vencer ou for revogado, o workflow
falha na publicação até um novo ser gravado no segredo.

### PR de fork

O job só roda quando o PR vem do próprio repo: um PR de fork não recebe o segredo, então o job
fica pulado. O workflow usa `pull_request` (não `pull_request_target`).

## O que não faz

- Não apaga desenhos. Cada PR deixa dois desenhos (`antes` e `depois`) na API; a API não apaga nada.
- Não valida o layout no servidor: publica o código, e um código recusado (422) falha o job com a
  linha e a coluna.
- Não lê Terraform com um parser HCL: a leitura é por linha e conta chaves. Um bloco com chave
  dentro de string pode sair errado.

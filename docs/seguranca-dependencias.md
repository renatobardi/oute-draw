# Vulnerabilidades em dependências

O que o CI procura, o que faz o PR cair e onde fica a triagem. Origem: [issue #294](https://github.com/renatobardi/oute-draw/issues/294).

## O que roda

| Onde | O quê | Cai quando |
| --- | --- | --- |
| workflow Vulnerabilidades, job `govulncheck` | `bash scripts/govulncheck.sh --docker`: `govulncheck ./...` dentro da imagem `golang:` do estágio de build do `Dockerfile` | há vulnerabilidade alcançável pelo código, nos módulos ou na biblioteca padrão |
| workflow Vulnerabilidades, job `npm-audit` | `node scripts/npm-audit.mjs`: `npm audit --omit=dev` contra `web/audit-excecoes.json` | há aviso alto ou crítico fora da triagem, ou uma exceção que não casa mais com nenhum aviso |
| workflow CI, jobs `image-pr` (PR) e `image` (`main`, antes de promover a `latest`) | Trivy na imagem construída | há vulnerabilidade alta ou crítica com correção publicada |

O workflow Vulnerabilidades roda em todo PR, em todo push na `main` e toda segunda-feira. Na máquina, `make vuln` roda os dois primeiros; o `govulncheck` exige a mesma linha de Go do `Dockerfile` e recusa outra (`make vuln GOVULNCHECK_ARGS=--docker` usa a imagem).

O Dependabot (`.github/dependabot.yml`) abre os PRs de atualização. Nenhum é mesclado sozinho.

## Quando o CI cai por um aviso

1. Atualize a dependência, se a correção cabe na faixa de versão que o projeto já aceita.
2. Se quem prende a versão é um pacote de terceiros, e a correção é compatível, use `overrides` no `web/package.json`.
3. Só se não houver correção, e não houver caminho de exploração neste app, registre a exceção em `web/audit-excecoes.json`: pacote, aviso (GHSA), motivo e quando ela sai. A exceção sem motivo não passa, e a que ficou velha derruba o CI até ser removida.

Para o `govulncheck` não há lista de exceções: o aviso dele já é de código alcançável.

## Triagem de 23/12/2026

`npm audit --omit=dev` antes: 15 pacotes com aviso (1 crítico, 11 altos, 1 moderado, 2 baixos). Depois: 4 baixos, todos do mesmo aviso do `katex`.

| Pacote | Severidade | Decisão | Motivo |
| --- | --- | --- | --- |
| `cross-spawn` 7.0.6 | crítica | `overrides` para `^7.1.2` | Chega pelo `cross-env`, que o `@excalidraw/excalidraw` declara como dependência; é ferramenta de linha de comando e não entra no bundle. A correção é da mesma versão maior. |
| `lodash-es` 4.17.21 | alta | `overrides` para `^4.18.1` | O `chevrotain` 11 fixa a 4.17.21 exata. Com a 4.18.1 saem também os avisos em cadeia de `chevrotain`, `@chevrotain/gast`, `@chevrotain/cst-dts-gen`, `chevrotain-allstar`, `langium` e `@mermaid-js/parser`. |
| `nanoid` 3.3.3, no `@excalidraw/excalidraw` | alta | `overrides` para `^3.3.20` | O pacote fixa a 3.3.3 exata; a 3.3.20 é da mesma linha. |
| `nanoid` 4.0.2, no `@excalidraw/mermaid-to-excalidraw` | alta | `overrides` para `^5.1.16` | A linha 4 não recebeu a correção. A 5 tem a mesma API usada (`nanoid()`), só deixou de aceitar Node antigo. |
| `image-size` 1.2.1 | alta | `overrides` para `^2.4.0` | O `pptxgenjs` declara o pacote, mas o código publicado dele não o importa (procura um módulo `sizeof`, e só fora do navegador), e o campo `browser` o desliga. O app só entrega ao PPTX o PNG que o próprio canvas gerou, com largura e altura dadas. A troca de versão maior não tem quem a sinta. |
| `katex` 0.16.47 | baixa | exceção | Ver `web/audit-excecoes.json`. |

Os `overrides` de `lodash-es` e de `nanoid` mudam código que roda no navegador, na conversão de Mermaid, que os testes do Node não exercitam. A conversão foi rodada no Chrome antes e depois (fluxograma, sequência, classe, pizza, gitGraph e um texto inválido), e o resultado foi idêntico.

Um `overrides` que deixou de ser preciso (o pacote de terceiros passou a pedir a versão corrigida) sai do `web/package.json`: ele não some sozinho.

## O que o Dependabot não vê

A imagem do oauth2-proxy em `deploy/compose.yaml` tem a tag escrita com variável (`:${OAUTH2_PROXY_TAG:-v7.15.4@sha256:…}`), e o Dependabot não lê tag assim. Essa versão, e o digest que a fixa, são conferidos à mão contra as [versões publicadas](https://github.com/oauth2-proxy/oauth2-proxy/releases).

A versão do `govulncheck` em `scripts/govulncheck.sh` e a do Trivy (a que a action fixada traz) também só mudam por PR.

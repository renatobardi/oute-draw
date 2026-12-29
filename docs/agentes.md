# Conectar um agente

Como ligar um agente ao Draw, por cliente. O que ele pode fazer, os escopos e os limites estão em [API e MCP](api.md).

Há três caminhos:

| Caminho | Quando usar |
|---|---|
| **MCP com OAuth** | O cliente aceita. A pessoa só autoriza numa tela; não há token para colar |
| **MCP com token** | O cliente deixa definir o cabeçalho `Authorization`; também serve a CLI sem navegador e a CI |
| **API REST com token** | O agente não fala MCP. Mande-o ler `https://draw.oute.pro/llms.txt`: é um texto só, com as chamadas e a linguagem |

O mesmo passo a passo está no app, na página **Integrações** do workspace, com um teste que diz se o agente chegou.
O token se cria ali, no passo que o pede, e aparece uma vez. Nos exemplos ele vem da
variável de ambiente `DRAW_TOKEN`, para não ficar escrito em arquivo:

```sh
export DRAW_TOKEN='draw_…'
```

## O que foi conferido

Em **26/12/2026**, contra o app rodando na própria máquina (`http://127.0.0.1`), sem o proxy de login na frente. "Sim" é o
que foi feito e visto. "Não conferido" quer dizer que ninguém tentou, não que não funciona.

| Cliente | Versão | OAuth | Token | Criar, ler, mudar, exportar, comentar |
|---|---|---|---|---|
| Claude Code | 2.1.358 | Sim (`claude mcp login`) | Sim (`.mcp.json` com variável) | Criou, trocou o código, viu a imagem PNG e comentou, a partir de um pedido em português. Ler o código com `get_scene`: não conferido |
| Codex (CLI) | 0.180.0 | Sim (`codex mcp add`) | Configurou; a chamada com token não foi conferida | As cinco, chamadas pelo cliente **sem modelo**: não havia conta da OpenAI. Um pedido em linguagem natural não foi conferido |
| Pi | 1.12.0 | Sim (`pi mcp login`) | Sim | Conectou e listou as 15 ferramentas. Nenhuma foi chamada: não havia conta de modelo |
| Agente sem MCP (Claude Code só com `curl`) | 2.1.358 | — | Sim | Criou, viu a imagem, trocou o código e entregou o link, lendo só `/llms.txt` |
| Claude (app e web) | — | Não conferido | Não conferido | Não conferido: exige um endereço público |
| Antigravity | — | Não conferido | Não conferido | Não conferido |
| Manus | — | Não conferido | Não conferido | Não conferido |
| Cursor (chamado Grok Build desde 30/11/2026) | — | Não conferido | Não conferido | Não conferido |
| Devin (CLI) | 3000.18.1 | Não conferido | Sim (o JSON da entrada do Cursor, com variável) | As cinco, com sucesso: criar, ler, mudar, exportar e comentar |
| Devin Desktop | — | Não conferido | Não conferido | Não conferido |

A linha do Devin (CLI) é de outra conferência: feita pelo dono da instalação em **28/12/2026**, contra a produção.

Para os não conferidos, os passos abaixo vêm da documentação de cada um, lida em 26/12/2026 (a do Devin (CLI), em 28/12/2026; a do Devin Desktop, em 29/12/2026). O registro de cliente do
Draw aceita os endereços de retorno que Claude, Antigravity e Cursor documentam (conferido registrando cada um).

## Claude Code

OAuth:

```sh
claude mcp add --transport http draw https://draw.oute.pro/mcp
```

```sh
claude mcp login draw
```

Token, num `.mcp.json` na raiz do projeto (o arquivo guarda o nome da variável, não o token):

```json
{
  "mcpServers": {
    "draw": {
      "type": "http",
      "url": "https://draw.oute.pro/mcp",
      "headers": { "Authorization": "Bearer ${DRAW_TOKEN}" }
    }
  }
}
```

Conferir: `claude mcp list`. Com um cabeçalho `Authorization` configurado, ele não tenta o OAuth: para trocar, tire o cabeçalho.
[Documentação](https://code.claude.com/docs/en/mcp).

## Codex

OAuth (o próprio `add` abre a autorização; `codex mcp login draw` refaz):

```sh
codex mcp add draw --url https://draw.oute.pro/mcp
```

Token:

```sh
codex mcp add draw --url https://draw.oute.pro/mcp --bearer-token-env-var DRAW_TOKEN
```

Conferir: `codex mcp list`. [Documentação](https://learn.chatgpt.com/docs/extend/mcp).

## Pi

Vale para o pacote `@earendil-works/pi-coding-agent`. O antigo, `@mariozechner/pi-coding-agent`, foi descontinuado e não fala MCP.

OAuth:

```sh
pi mcp add draw --url https://draw.oute.pro/mcp
```

```sh
pi mcp login draw
```

Token:

```sh
pi mcp add draw --url https://draw.oute.pro/mcp --bearer-token-env-var DRAW_TOKEN
```

Conferir: `pi mcp list`. [Documentação](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md).

## Claude (app e web)

Não conferido. Em <https://claude.ai/customize/connectors>: **Add** → **Add custom connector** → endereço
`https://draw.oute.pro/mcp` → **Continue** → em *Sign-in method*, OAuth, com *Automatic registration* → **Add** → **Connect**.
Num plano de equipe, quem adiciona o conector é quem administra a organização.
[Documentação](https://claude.com/docs/connectors/custom/add-unlisted).

## Antigravity

Não conferido. Em `~/.gemini/config/mcp_config.json`, só o endereço, e ele pede a autorização:

```json
{ "mcpServers": { "draw": { "serverUrl": "https://draw.oute.pro/mcp" } } }
```

Para usar token, acrescente `"headers": { "Authorization": "Bearer draw_…" }`. A documentação não diz se o arquivo aceita variável de
ambiente: assim o token fica escrito nele. Prefira o OAuth. [Documentação](https://antigravity.google/docs/mcp).

## Manus

Não conferido. **Connectors** → **Create** → **Add MCP by URL**, com o endereço `https://draw.oute.pro/mcp` e o token como
*Bearer token*. A documentação não diz se um servidor adicionado assim aceita OAuth.
[Documentação](https://manus.im/docs/integrations/custom-mcp).

## Cursor (Grok Build)

Não conferido. Em `~/.cursor/mcp.json`, só o endereço, e ele pede a autorização:

```json
{ "mcpServers": { "draw": { "url": "https://draw.oute.pro/mcp" } } }
```

Com token: `"headers": { "Authorization": "Bearer ${env:DRAW_TOKEN}" }`. [Documentação](https://docs.grok.com/build/agents-window/mcp).

## Devin (CLI)

Conferido com token, na versão 3000.18.1. O OAuth não foi conferido. Num `.devin/mcp_config.json` na raiz do projeto
(o arquivo guarda o nome da variável, não o token):

```json
{
  "mcpServers": {
    "draw": {
      "url": "https://draw.oute.pro/mcp",
      "headers": { "Authorization": "Bearer ${env:DRAW_TOKEN}" }
    }
  }
}
```

O que foi conferido é este conteúdo, o mesmo da entrada do Cursor. O nome e o lugar do arquivo abaixo vêm só da documentação
do Devin, lida em 28/12/2026: para só você, `.devin/mcp_config.local.json`, que o Git ignora; para todos os seus projetos,
`~/.config/devin/mcp_config.json` (no Windows, `%APPDATA%\devin\mcp_config.json`). Esses arquivos valem a partir da CLI
v3000.3; antes disso os servidores ficavam no `config.json`. Sem `"transport"`, um endereço é tratado como HTTP.

Ver o que ele leu: `devin mcp list`. [Documentação](https://docs.devin.ai/cli/extensibility/mcp/configuration).

## Devin Desktop

Não conferido: ninguém conectou o Draw por ele ainda. O Devin Desktop roda o agente Devin Local, que usa o mesmo formato e os mesmos
arquivos do Devin (CLI). A documentação, lida em 29/12/2026, diz que o MCP se configura em arquivos locais: `.devin/mcp_config.json`
na raiz do projeto (vai para o Git), `.devin/mcp_config.local.json` (o Git ignora) e `~/.config/devin/mcp_config.json` para todos os
seus projetos. Ela diz também que o agente aceita os transportes stdio, HTTP e SSE, e OAuth para servidor remoto. Ela diz que o Devin Local
divide o agente com a CLI e que toda customização usa o formato e a descoberta da CLI, então vale o JSON com `${env:…}` conferido
no Devin (CLI).

O Devin Desktop é um app de janela, e a documentação não diz de onde ele lê a variável `DRAW_TOKEN`. Guarde o token numa variável de
ambiente que o app veja ao abrir (por exemplo, abra o app a partir do terminal em que você fez o `export`) e confira, em Customize,
MCPs, que o Draw conectou.

O conteúdo é o mesmo da entrada do Cursor, com a variável:

```json
{
  "mcpServers": {
    "draw": {
      "url": "https://draw.oute.pro/mcp",
      "headers": { "Authorization": "Bearer ${env:DRAW_TOKEN}" }
    }
  }
}
```

Ver o que ele leu: na janela Agents, Customize, aba MCPs, "This computer"; ali se liga, desliga e atualiza cada servidor. O agente pede
aprovação antes de chamar cada ferramenta. [Documentação](https://docs.devin.ai/desktop/devin-local/customizations).

## Agente sem MCP

Diga a ele, com `DRAW_TOKEN` no ambiente:

> Leia https://draw.oute.pro/llms.txt e use a API do Draw para … O token está na variável de ambiente DRAW_TOKEN.

Se o agente recusa comandos com `$DRAW_TOKEN`, o `curl` lê a variável sozinho:
`curl --variable %DRAW_TOKEN --expand-header 'Authorization: Bearer {{DRAW_TOKEN}}' …`.

## Quando não conecta

| O que se vê | O que conferir |
|---|---|
| `401` | Token colado errado, vencido ou revogado; ou a pessoa saiu do workspace |
| `403` | Falta o escopo, o papel da pessoa não permite, o workspace está suspenso, ou há termos novos a aceitar |
| O cliente não chama nada | Endereço errado (tem de terminar em `/mcp`), ou o cliente não manda o cabeçalho |
| `429` | Limite de taxa: espere o `Retry-After` |

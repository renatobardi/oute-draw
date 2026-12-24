# oute-draw

Quadro branco do oute: um workspace de desenhos e diagramas, auto-hospedado. Um binário Go serve a API, a colaboração ao vivo e o app web embutido; o
estado fica num Postgres.

O editor de canvas é uma biblioteca open source (avisos de licença em
[`THIRD_PARTY_LICENSES`](THIRD_PARTY_LICENSES)). Workspace, armazenamento, colaboração, links,
histórico, comentários, apresentações e chamadas são deste repositório.

## O que tem

| Recurso | Como funciona aqui |
|---|---|
| Workspace | Dashboard com miniaturas, coleções, busca por título **e pelo texto dentro do desenho**, duplicar, lixeira |
| Salvamento | Automático e incremental; o servidor faz merge por elemento, então dois editores nunca se sobrescrevem |
| Colaboração ao vivo | WebSocket: cursores, seleção e edição em tempo real; reconecta e ressincroniza sozinho |
| Links de compartilhamento | Sem login: leitura ou edição, senha opcional, validade, revogação; link de apresentação e código de incorporação |
| Incorporar como imagem | Token que só entrega o desenho em SVG, sem login, para Markdown e HTML ([detalhes](docs/formatos.md#incorporar-como-imagem)) |
| Comentários | Pinos no canvas, conversas com respostas, resolver/reabrir, atualização ao vivo |
| Histórico de versões | Pontos automáticos + versões nomeadas, prévia e restauração (que também pode ser desfeita) |
| Apresentações | Cada frame é um slide: ordenar, apresentar em tela cheia com laser, exportar **PDF** e **PPTX** |
| Chamada de voz e tela | WebRTC ponto a ponto entre quem está no desenho |
| Biblioteca | Biblioteca pessoal de formas salva no servidor; ícones genéricos, de marcas (Simple Icons), de nuvem (AWS, Azure e Google Cloud oficiais, baixados no build; ver [`NOTICE`](NOTICE)) e do time (SVG enviado, guardado como PNG), com busca por nome |
| Diagrama como código | [Linguagem própria](docs/dsl.md) (PT/EN) ou Mermaid flowchart, com layout automático e painel de código em sincronia com o desenho |
| API e MCP para agentes | [REST e servidor MCP](docs/api.md) com token por pessoa, escopos, revogação na hora, limites e registro das chamadas |
| Texto para diagrama (IA) | Opcional: US$ 1,00 de crédito, uma vez por conta (`OPENROUTER_API_KEY`), e depois a chave própria da pessoa, de OpenRouter, OpenAI, Anthropic, Google Gemini, Groq, Mistral ou DeepSeek (`DRAW_SECRET_KEY`); Mermaid para diagrama funciona sempre |
| Membros e papéis | Admin, editor e leitor; o papel é de cada workspace, e entra-se nele por convite. O login é pelo Google (oauth2-proxy), aberto a qualquer conta ou só a uma lista |
| Arquivos | Salva no formato nativo [`.draw`](docs/formato-draw.md) (e, como opção compatível, `.excalidraw`); importa os dois (vários de uma vez), com as imagens. [draw.io e PlantUML](docs/formatos.md) entram; draw.io e Visio (`.vsdx`) saem |

### Limites

- **Permissão por workspace, não por coleção:** quem é membro vê todos os desenhos do workspace.
- **Sem criptografia ponta a ponta**: o servidor é seu e guarda os desenhos em claro no seu Postgres.
- **Chamadas sem TURN por padrão**: atrás de NAT restritivo é preciso configurar um (`DRAW_ICE_SERVERS`).
- **Notificação só de menção** (`@`), no app e, com SMTP configurado, por e-mail. Sem modo "seguir o apresentador".
- A IA cobre só texto para diagrama.

## Arquitetura

```
navegador ── nginx (host) ── oauth2-proxy ── oute-draw (Go) ── Postgres (schema do app)
                              login Google     API + WebSocket + app web embutido
```

- `cmd/oute-draw` — o binário. `internal/server` — HTTP, WebSocket e autorização.
  `internal/store` — a única parte que fala com o Postgres (migrações embutidas, aplicadas na
  subida). `internal/scene` — modelo do desenho, adaptador `.excalidraw` e merge de elementos por versão. `internal/hub` — salas de
  colaboração em memória (só retransmitem; nada se perde se caírem).
- `web/` — React + Vite. O build vai para `web/dist` e é embutido no binário.
- **Identidade**: o app confia no header `X-Forwarded-Email` que o oauth2-proxy define. Por
  isso só o proxy alcança o app, e o nginx limpa esse header de qualquer cliente; com
  `DRAW_PROXY_SECRET`, o proxy também prova que o pedido passou por ele. Sem login
  passam a home, o card de entrada, os links de compartilhamento e a API para agentes
  (`/api/v1/` e `/mcp`); os dois últimos só respondem a um token válido, que o app confere.
- **Linguagem de diagrama no servidor**: o código é o de `web/src/dsl`, empacotado em
  `web/dist-agent` e executado por um interpretador JavaScript em Go (`internal/dsl`), com limite
  de tempo e de execuções simultâneas. `internal/render` gera o SVG da exportação.

## Desenvolvimento

Precisa de Go, Node 26 e um Postgres com um schema em que o papel possa criar tabelas.

```sh
make web     # build do app web (necessário antes do primeiro `go build`)
make dev     # API em :8080, logado como admin (DRAW_AUTH_MODE=dev)
cd web && npm run dev   # UI em :5173 com proxy para a API
make check   # o que o CI roda: gofmt, vet, tipos e testes
```

Os testes do servidor rodam contra um Postgres real (`DRAW_TEST_DATABASE_URL`) e apagam as
tabelas do schema de teste (`DRAW_TEST_DB_SCHEMA`, padrão `draw_test`).

## Configuração

| Variável | Padrão | Para quê |
|---|---|---|
| `DRAW_DATABASE_URL` | — | Conexão Postgres (obrigatória) |
| `DRAW_DB_SCHEMA` | — | `search_path` das conexões; use o schema do tenant |
| `DRAW_SECRET` | — | Assina a prova de senha dos links e cifra os tokens de link no banco; mínimo 32 caracteres |
| `DRAW_PROXY_SECRET` | — | Segredo entre o oauth2-proxy e o app: com ele, o e-mail do login só vale com a credencial do proxy (`docs/deploy.md`, seção 24); mínimo 32 caracteres |
| `DRAW_AUTH_MODE` | `proxy` | `proxy` confia no header do oauth2-proxy; `dev` loga todos como admin (**nunca em rede**) |
| `DRAW_DEV_ANYWHERE` | — | `1` deixa o modo `dev` ouvir fora do loopback. Sem ela, o app recusa subir assim |
| `DRAW_ADMIN_EMAILS` | — | E-mails que são admin, separados por vírgula |
| `DRAW_DEFAULT_ROLE` | `editor` | Papel de quem entra pela primeira vez (`editor` ou `viewer`) |
| `DRAW_SIGNUP` | `closed` | `open` deixa qualquer pessoa que faz login criar um workspace, e o login sozinho não põe ninguém em nenhum |
| `DRAW_LOGIN_DOMAINS` | — | Lida pelo proxy: quem entra além de `emails.txt` (`*`: qualquer conta Google). O app não sobe com ela e `DRAW_SIGNUP=closed` (`docs/deploy.md`, seção 20) |
| `DRAW_LISTEN` | `:8080` | Endereço de escuta |
| `OPENROUTER_API_KEY` | — | A chave da casa no OpenRouter: paga o crédito de IA (US$ 1,00, uma vez por conta) |
| `DRAW_SECRET_KEY` | — | Cifra as chaves próprias do OpenRouter (`openssl rand -hex 32`); sem ela o campo some |
| `DRAW_AI_MODEL` | `openai/gpt-6-luna` | Modelo usado pela IA; só vale um da tabela de `internal/ai/price.go` |
| `DRAW_AI_VISION_MODEL` | — | Modelo que lê foto, print e PDF (#149); se preenchido, tem de estar na mesma tabela. Vazio: o anexo fica desligado |
| `DRAW_AI_DAILY_LIMIT_USD` | — | Teto do que a chave da casa paga por dia (UTC), somando todos os workspaces, em dólares. Vazio: sem teto (`docs/deploy.md`, seção 15) |
| `DRAW_EMAILS_FILE` | — | A lista `emails.txt` que o oauth2-proxy lê: token de API de quem não está nela é recusado. Sem a variável, ou com `DRAW_SIGNUP=open`, o app não consulta a lista |
| `DRAW_TRUSTED_PROXIES` | `1` em modo `proxy` | Quantos proxies na frente acrescentam ao `X-Forwarded-For`: de onde sai o endereço dos limites por visitante (`docs/limites.md`) |
| `DRAW_ICE_SERVERS` | STUN público | Servidores ICE das chamadas, em JSON |
| `DRAW_CSP` | `report` | Política de conteúdo: `report` só relata no console, `enforce` bloqueia, `off` não manda ([docs/cabecalhos.md](docs/cabecalhos.md)) |
| `DRAW_HSTS` | `auto` | `auto` manda HSTS quando `DRAW_PUBLIC_URL` é `https://`; `off` deixa o cabeçalho para o proxy da frente |

## Deploy

Imagem arm64 no GHCR a cada merge na `main`; o servidor puxa, e só sobe a que o CI assinou. O passo a passo para
colocar no ar (LXC, certificado, vhost) está em [`docs/deploy.md`](docs/deploy.md); o script que cria o LXC é `ops/provision_lxc.sh`.

## Licença

[MIT](LICENSE). As bibliotecas, fontes e ícones de terceiros mantêm as licenças deles
([`THIRD_PARTY_LICENSES`](THIRD_PARTY_LICENSES)); as marcas nos ícones de serviços são dos seus donos.

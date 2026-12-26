# Deploy

O oute-draw entra no host do mesmo jeito que o Backstage (oute-infra-ops ADR-0010, ADR-0011,
ADR-0018): um LXC com Docker Compose, o oauth2-proxy na frente com login Google, estado num
Postgres compartilhado e deploy por pull da imagem do GHCR. Este repositório entrega a imagem, o
`deploy/compose.yaml` e o script que cria o LXC; **o que existe** (LXC, vhost, certificado, tenant) é
declarado no `oute-catalog`, e o `oute-infra-ops` aplica o nginx, o deploy por pull e o monitor.

A ordem abaixo é a que evita subir algo quebrado.

## 1. Imagem

O merge na `main` publica `ghcr.io/renatobardi/oute-draw:sha-<commit>` (arm64). Só depois de ela subir,
responder, passar na varredura de vulnerabilidades e ser assinada é que a tag `latest`, a que a produção
puxa, passa a apontar para ela. Se um passo falha, a produção fica na imagem de antes.

A assinatura é a proveniência do GitHub: diz de que commit e de que workflow a imagem saiu. Para conferir,
de qualquer máquina com o `gh`:

```sh
gh attestation verify oci://ghcr.io/renatobardi/oute-draw:latest --repo renatobardi/oute-draw \
  --signer-workflow renatobardi/oute-draw/.github/workflows/ci.yml --source-ref refs/heads/main
```

O timer do host faz a mesma conferência antes de subir uma versão nova, desde 23/12/2026 (#293). Sem a assinatura do
`ci.yml` da `main`, ou se não der para saber, o que está rodando continua, o monitor do deploy fica vermelho com
`signature not verified`, e a próxima rodada tenta de novo.

**Voltar a uma versão anterior:** reverta o PR na `main`; o CI publica e assina uma imagem nova, e o timer a puxa. Se a versão
nova não fica saudável, o timer já volta sozinho para a de antes. **Se o serviço de assinaturas estiver fora do ar** e houver
pressa, a exigência se desliga no `oute-infra-ops`, esvaziando `backstage_deploy_signer` em `playbooks/draw-deploy.yml`.

**Até onde dá para voltar:** a migração `0032` tirou a coluna `users.role`, e uma imagem de antes da migração `0028` cita essa
coluna: ela não funciona mais com este banco. As voltas atrás das seções 13 a 23 que falam de imagens mais antigas que essa
ficam como registro; para voltar além dela é preciso restaurar também uma cópia do banco de antes da `0032`.

O repositório é público, mas o **pacote do GHCR costuma nascer privado** (confira): em
`https://github.com/users/renatobardi/packages/container/oute-draw/settings`, deixe a
visibilidade **Public**, ou faça `docker login ghcr.io` no LXC com um token de leitura de pacotes.

## 2. O que o Ansible faz e o que não faz

O `oute-infra-ops` só **renderiza** o nginx (`vhosts.yml`), o deploy por pull (`draw-deploy.yml`), o
monitor (`monitoring.yml`), o DNS interno (`dns.yml`) e o backup (`backup.yml`). Ele **não cria o LXC** nem **emite o certificado**:

| Etapa | Quem faz |
|---|---|
| Registrar LXC, vhost, certificado e tenant no catálogo | PR no `oute-catalog` (feito) |
| Criar o schema e o papel no banco | no LXC do banco (passo 3) |
| Liberar o IP do LXC no firewall do banco | no repositório do banco (passo 4) |
| Criar o LXC, Docker, firewall do LXC, checkout e `.env` | `./ops/provision_lxc.sh` **deste** repositório (passo 6) |
| DNS público e certificado | você, com `certbot` no host (passos 5 e 7) |
| vhost, deploy por pull, monitor, DNS interno e backup | Ansible (passos 8 e 10) |

## 3. Schema no Postgres

Formato "um schema por app" (ADR-0003): um papel dono do schema do app, mais um de leitura. Quem os cria é o script do
repositório do banco, no LXC dele; ele só cria o que falta e mostra as senhas **uma vez**. Guarde-as no cofre.

O app não cria schema nem extensão: só tabelas dentro do schema que recebe, e aplica as próprias
migrações ao subir. O backup vem junto no dump do banco (ADR-0015).

## 4. Firewall do banco

O banco só aceita conexões de LXCs listados. O IP do LXC do app entra na lista por PR no repositório do banco, que reaplica o
firewall depois do merge. Sem isso o app **não conecta** (a conexão dá timeout).

## 5. DNS e login Google

- **DNS público:** um registro `A` de `draw.oute.pro` apontando para o IP público do servidor. Precisa estar propagado antes do passo 7.
- **Login Google:** um cliente OAuth com redirect `https://draw.oute.pro/oauth2/callback`. Client id e
  secret vão para o cofre.

## 6. Criar o LXC

Do computador com acesso ao host, na raiz deste repositório:

Os endereços e nomes desta instalação não estão no repositório. Copie `ops/local.env.example` para `ops/local.env`, que o
Git ignora, e preencha; guarde uma cópia no cofre. O script lê dali. Para os comandos deste documento que usam
`$OUTE_HOST` e `$LXC_NAME`, carregue o arquivo antes no terminal: `set -a; . ops/local.env; set +a`.

```sh
./ops/provision_lxc.sh --check   # só confere, não muda nada
./ops/provision_lxc.sh           # cria o LXC e prepara tudo
```

O script cria o LXC (IP fixo, 512 MiB, Docker aninhado), instala Docker e git, aplica um
firewall **dentro** do LXC (a porta do app só aceita o endereço da bridge do host, de onde o nginx vem, e o monitor, que testa a porta),
clona o repositório em `/opt/app` e monta o `.env`. Ele **pergunta no terminal** (sem eco) a senha do
banco, o client id e o client secret do Google e o seu e-mail Google; envia por stdin, nunca em
linha de comando, e grava com permissão 600. Os segredos do app e do cookie são gerados na hora. Rodar de
novo mantém tudo o que já estiver preenchido.

## 7. Certificado

No host, com o DNS propagado. O nginx do host já responde ao desafio HTTP-01 de qualquer nome na porta 80
(servidor padrão, webroot `/var/www/acme`):

```sh
sudo certbot certonly --webroot -w /var/www/acme -d draw.oute.pro
```

## 8. vhost (Ansible)

O catálogo precisa já conter o draw (o Backstage relê o `oute-catalog` a cada 30 minutos). Em `ansible/`
do `oute-infra-ops`, **sempre `--check` primeiro**, uma entidade por vez:

```sh
ansible-playbook playbooks/vhosts.yml --check --diff -K -e '{"vhosts_only": ["draw.oute.pro"]}'
ansible-playbook playbooks/vhosts.yml -K -e '{"vhosts_only": ["draw.oute.pro"]}'
```

O vhost faz três coisas que não são opcionais:

- **`websocket` e `proxy_read_timeout` longo**: a colaboração ao vivo é um WebSocket sempre aberto.
- **Limpar os headers de identidade**: o app confia no `X-Forwarded-Email`. Sem isso, e sem o oauth2-proxy
  na frente, qualquer um se passaria por você.
- **`security_headers: true` manda `X-Frame-Options: DENY`**, o que desliga o "código de incorporação" dos
  links (o iframe é recusado pelo navegador). É deliberado: desenhos não são enquadrados por outros sites.
  A [incorporação como imagem](formatos.md#incorporar-como-imagem) não usa iframe e funciona com esse header.

## 9. Subir o app

```sh
./ops/provision_lxc.sh --up
```

Baixa a imagem, sobe o compose, espera ficar saudável e confere o `/ping` do oauth2-proxy.
Se o pull falhar, o pacote do GHCR está privado (passo 1).

## 10. Deploy contínuo e monitor

`playbooks/draw-deploy.yml` instala o timer `oute-draw-deploy`, que a cada 5 minutos atualiza `/opt/app`,
puxa a imagem e só troca se o container ficar saudável (`/oute-draw -healthcheck`); se não ficar, volta
para o par anterior e avisa o monitor. Aplique **depois** do passo 9 (sem o LXC o timer só falha) e
rode `monitoring.yml` em seguida, para criar o monitor `oute-draw-deploy`:

```sh
ansible-playbook playbooks/draw-deploy.yml --check --diff -K
ansible-playbook playbooks/draw-deploy.yml -K
ansible-playbook playbooks/monitoring.yml -K
```

App novo ou mudança de rota pede também `dns.yml` (inclui o `/etc/hosts` das LXCs) e `backup.yml`, e a conferência é
`site.yml --check` dando `changed=0` (`AGENTS.md`, "App novo ou mudança de rota").

Monitores, sem rota nova sem login: `https://draw.oute.pro/ping` (nginx, certificado e
proxy) e `GET /healthz` de dentro do LXC (o app e o banco).

## 11. Conferência depois de subir

1. `https://draw.oute.pro` sem cookie mostra a home pública; `https://draw.oute.pro/login` mostra o card "Entrar". Com sessão, `https://draw.oute.pro` abre o workspace (ver a seção 12).
2. Criar um desenho, desenhar, voltar: a miniatura aparece.
3. Abrir o mesmo desenho em duas abas: o cursor de uma aparece na outra (WebSocket passando pelo nginx).
4. Criar um link de leitura e abri-lo numa janela anônima: abre sem login.
5. Na janela anônima, `https://draw.oute.pro/api/scenes` deve responder 401 ou ir para o login.

**Com o cadastro aberto** (seção 20), qualquer conta Google entra, e o que ela alcança são os workspaces em que é membro.
Põe-se alguém por convite, em **Membros**, e tira-se ali também, em "Remover": os tokens de API da pessoa param junto.
Ninguém edita arquivo no servidor para isso.

**Com o cadastro fechado,** quem entra é a lista `emails.txt` no LXC. O que cada pessoa pode fazer é o papel dentro do app:
`DRAW_ADMIN_EMAILS` define os admins, os demais entram com `DRAW_DEFAULT_ROLE`, e um admin muda papéis em
**Membros**.

### Saída de uma pessoa, com o cadastro fechado

1. No app, um admin abre **Tokens de API**, marca **Tokens de todos** e revoga todos os tokens com o e-mail
   da pessoa. O app recusa o token de quem está fora de `emails.txt`, mas o token não revogado **volta a
   valer** se o e-mail voltar à lista.
2. No LXC, em `/opt/app`, tire o e-mail de `emails.txt` (e de `DRAW_ADMIN_EMAILS` no `.env`, se for admin).
3. Recrie os dois containers, para os dois lerem o arquivo e o `.env` novos (um editor que troca o arquivo
   deixa o container com o antigo):

   ```sh
   docker compose -f deploy/compose.yaml --env-file .env up -d --force-recreate
   ```

4. Links de compartilhamento e de imagem que a pessoa criou **continuam valendo**: em cada desenho, revogue
   os que não devem ficar.

O app lê `emails.txt` como o oauth2-proxy: um e-mail por linha, `#` comenta a linha. Se o arquivo não puder
ser lido, a API e o MCP respondem 500 a todo token.

## Migrando de outros quadros

No quadro de origem, exporte os desenhos como arquivos `.excalidraw`. No dashboard do
oute-draw, **Importar** aceita vários arquivos de uma vez e leva as imagens junto; importe
dentro de uma coleção para já deixá-los organizados. Comentários, histórico e links não vêm
no arquivo e não são migrados.

## 12. Home pública e login (mudança do proxy)

A home e o card de entrada são públicos; o workspace e a API privada continuam atrás do login.
O que muda no `deploy/compose.yaml` do oauth2-proxy:

- `OAUTH2_PROXY_SKIP_AUTH_ROUTES` ganha `GET=^/$` e `GET=^/login$`: sem cookie, o proxy deixa passar
  essas duas páginas. São só a casca do SPA; os dados continuam pedindo sessão.
- `OAUTH2_PROXY_SKIP_PROVIDER_BUTTON` **continua `true`** (como estava antes da #10). A #10 pedia `false`;
  o Bardi decidiu manter `true` no PR #31. Com `true`, quem cai direto numa página do proxy vai ao Google
  sem a tela intermediária do proxy. A entrada normal é a do app: o botão "Entrar com Google" de `/login`
  aponta para `/oauth2/start?rd=<próxima página>`.
- `/api/me` **não** entra nas rotas livres. Sem sessão o proxy responde **401** (o pedido vai com
  `Accept: application/json`), e é assim que o SPA decide entre a home e o workspace. Com sessão,
  `/` abre o workspace; com e-mail fora da lista, o proxy responde **403** e o card mostra o aviso.

Como o SPA decide em `/`: pergunta `GET /api/me` — 200 abre o workspace, 401 mostra a home, 403
mostra o card com o aviso de acesso. Os casos ficam no código (`web/src/session.ts`,
`web/src/pages/Entry.tsx`) e a regressão das rotas privadas no teste Go
(`internal/server/access_test.go`): sem sessão, todas as rotas da API privada respondem 401.

**Ordem de aplicar** (depois do merge do PR):

1. Merge na `main` e publicação da imagem `latest` (passo 1). Sem a imagem nova a casca antiga não tem a home.
2. Conferir no `oute-infra-ops` que o vhost do `draw.oute.pro` não tem regra de rota para `/` nem
   `/login`: `ansible-playbook playbooks/vhosts.yml --check --diff -K -e '{"vhosts_only": ["draw.oute.pro"]}'`.
   **Não verificado** neste repositório; se o `--check` mostrar mudança, aplique o `vhosts.yml` antes
   do passo 3. Se não mostrar, não há passo de nginx.
3. Atualizar o `compose.yaml` no LXC: o timer `oute-draw-deploy` puxa `/opt/app` a cada 5 minutos e
   troca a imagem só se ficar saudável. O timer também recria o `oauth2-proxy` quando o compose
   muda: em 22/12/2026, depois do merge do #268, que só acrescentou
   `OAUTH2_PROXY_APPROVAL_PROMPT: auto`, o redirecionamento de `/oauth2/start` passou de
   `approval_prompt=force` para `auto` sem nenhum comando no LXC, medido de fora. Para conferir
   uma mudança de rota, use, em `/opt/app`, `docker compose -f deploy/compose.yaml --env-file .env ps` e
   `docker compose -f deploy/compose.yaml --env-file .env config | grep SKIP_AUTH_ROUTES` (imprime só as rotas, sem segredos).
4. Conferência, sem cookie e numa janela anônima:
   - `curl -s -o /dev/null -w '%{http_code}\n' https://draw.oute.pro/login` → `200`.
   - `curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' https://draw.oute.pro/api/me` → `401`.
   - Abrir `https://draw.oute.pro`: aparece a home; "Entrar com Google" leva ao login Google.
   - Com sessão, `https://draw.oute.pro` abre o workspace.
5. Rollback: reverta o PR na `main` (seção 1); o timer atualiza o `deploy/compose.yaml` e recria o proxy.
   Sem mudança de dado; o banco não é tocado.

### Página do convite (#279)

`GET=^/convite$` também passa sem login. É a mesma casca do app, sem dado: o token do convite vem depois do `#`
e nunca chega ao servidor. Só esse endereço exato e só `GET`; ver o convite (`POST /api/invites/preview`) e aceitá-lo continuam pedindo sessão. Uma imagem
anterior responde nele com a casca dela. O convite **não** põe a pessoa em `emails.txt`: com o cadastro
fechado, inclua o e-mail na lista antes de mandar o link.

Conferência, sem cookie: `curl -s -o /dev/null -w '%{http_code}\n' https://draw.oute.pro/convite` → `200`.

### Containers endurecidos (#297)

O `deploy/compose.yaml` sobe os dois containers sem escrita em disco, sem capacidades do kernel, sem ganho de
privilégio, com teto de processos e com o log limitado a 100 MB por container. O `.env` continua um só, mas cada
container recebe vazios os segredos do outro. Segredo novo no `.env` entra também na lista do container que não o usa.

Conferência, no LXC: `docker compose -f deploy/compose.yaml --env-file .env ps` mostra os dois de pé, e
`docker inspect draw-draw-1 --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}'` diz `true [ALL]`.

## 13. Formato dos elementos no banco (#13)

O app aceita os dois formatos e a API continua falando `.excalidraw`. O que muda é o que fica gravado em
`scenes.elements` e `scene_versions.elements`: o formato antigo ou o modelo do [`.draw`](formato-draw.md).

**A conversão não roda na subida.** Uma imagem anterior à #13 não lê o modelo novo, e o timer de deploy
pode voltar para a imagem anterior. Converta só depois que a imagem com a #13 estiver rodando sem problema.

No LXC, em `/opt/app`:

```sh
docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps draw -format status  # formato em uso
docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps draw -format check   # ensaia, não grava
docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps draw -format up      # converte
```

- Todos os comandos imprimem `model` (se o banco está no modelo novo). Só `check`, `up` e `down` imprimem as
  contagens de cenas, versões e elementos lidos. O `status` retorna antes de contar
  (`Format`, em `internal/store/format.go`) e sempre mostra zero nas contagens.
- A conversão é uma transação só. Se algum elemento não voltaria igual, o comando falha com o id da linha
  e nada é gravado. Nesse caso, pare.
- Enquanto a conversão roda, quem está salvando espera; o app não precisa parar.
- A biblioteca pessoal (`users.library`) não é convertida.

### Voltar atrás

```sh
docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps draw -format down
```

`down` converte de volta tudo o que estiver gravado, inclusive o que foi desenhado depois do `up`.
**Antes de voltar para uma imagem anterior à #13, rode o `down` com a imagem atual.**

### Ensaiar numa cópia

Restaure um dump do schema do app num Postgres descartável e aponte o binário para ele
(`DRAW_DATABASE_URL`, `DRAW_DB_SCHEMA`, `DRAW_AUTH_MODE=dev`): `-format check`, `up` e `down`.
O dump tem os desenhos de todos: apague a cópia e o arquivo depois.

## 14. API para agentes e MCP (mudança do proxy, #23)

> **O merge pode abrir estas rotas em produção sem outro passo.** O timer `oute-draw-deploy` atualiza
> `/opt/app` e a imagem a cada 5 minutos (passo 10), e recria o `oauth2-proxy` quando o compose muda
> (verificado em 22/12/2026 com o #268; ver a seção 12, passo 3).

`OAUTH2_PROXY_SKIP_AUTH_ROUTES` ganha `^/api/v1/` e `^/mcp$`: o proxy deixa passar sem sessão, porque um
agente não faz login no Google. Quem protege é o app: sem um token de API válido, **toda** rota sob esses dois
caminhos responde 401, até as que não existem e a descrição OpenAPI. O cabeçalho de identidade do proxy não
vale nelas. Um token não abre nenhuma outra rota.

- **Ordem:** com o compose novo e a imagem antiga, `/api/v1/…` responde 404 e `/mcp` mostra a casca pública do
  app; nenhum dado fica exposto.
- **Tirar uma pessoa de `emails.txt` recusa os tokens dela** (#68): o app lê a mesma lista, por
  `DRAW_EMAILS_FILE` no `compose.yaml`. Siga o procedimento "Saída de uma pessoa" (seção 11). Sem essa variável
  o app não consulta a lista, avisa no log ao subir, e os tokens valem até vencer ou serem revogados.
- **Migração:** `0003_api_tokens.sql` cria `api_tokens` e `api_calls` na subida. Uma imagem anterior ignora as duas.
- **CPU e memória:** montar um diagrama usa CPU no servidor: até 2 de cada vez, 20 segundos cada.

Conferência, de fora e sem cookie:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://draw.oute.pro/api/v1/me   # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://draw.oute.pro/mcp  # 401
curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' https://draw.oute.pro/api/me  # 401
```

Para distinguir quem respondeu: o 401 do app traz `a valid API token is required` no corpo.

**Rollback:** tire as duas rotas do `deploy/compose.yaml` por PR; o timer recria o `oauth2-proxy` depois do merge.
Os agentes perdem o acesso e o resto do app não muda.

## 15. IA: crédito por workspace e chave própria (#146, #162, #281)

O primeiro workspace que cada conta cria recebe **US$ 1,00** de crédito de IA, uma vez, como degustação, dividido entre os membros e pago pela chave da casa (`OPENROUTER_API_KEY`).
Gasto o crédito, cada pessoa salva **uma chave própria** (OpenRouter ou outro provedor, ver "Chave própria em vários provedores") em Configurações. Toda chamada à IA passa por
`internal/ai` (API do OpenRouter, `https://openrouter.ai/api/v1`): ele escolhe a chave, lê o custo que o
OpenRouter devolve na resposta (`usage.cost`) e debita esse custo. Sem custo na resposta, multiplica o `usage`
pela tabela de preço; fora da tabela, debita o teto reservado. A ordem é: chave própria salva, depois crédito com saldo, depois `402`.

| Variável | Para quê | Sem ela |
|---|---|---|
| `OPENROUTER_API_KEY` | A chave da casa no OpenRouter. Paga o crédito. | Sem crédito. A chave própria funciona se houver `DRAW_SECRET_KEY`. |
| `DRAW_AI_MODEL` | Modelo das chamadas. Só vale um da tabela de `internal/ai/price.go`. | `openai/gpt-6-luna` |
| `DRAW_AI_VISION_MODEL` | Modelo que lê foto, print e PDF (#149). Se preenchido, tem de estar na mesma tabela. | Vazio: o anexo fica desligado no diálogo de IA e `POST /api/ai/image-to-diagram` responde 501. |
| `DRAW_SECRET_KEY` | Cifra as chaves próprias no banco (AES-256-GCM). 64 caracteres hexadecimais: `openssl rand -hex 32`. | O campo de chave própria some. Só vale o crédito. |
| `DRAW_AI_DATA_POLICY` | Quem pode atender uma chamada que passa pelo OpenRouter: `deny` (só provedores que não coletam o conteúdo) ou `zdr` (só os de retenção zero). Vale para a chave da casa e para a chave própria do OpenRouter; os outros provedores são chamados direto e não recebem isso. | `allow`, o padrão do OpenRouter: qualquer provedor do modelo, inclusive os que guardam o conteúdo e treinam com ele. |
| `DRAW_AI_PROVIDERS` | Lista fechada de provedores do OpenRouter que podem atender, por slug, separados por vírgula. | Qualquer um que a política acima permita. |
| `DRAW_AI_DAILY_LIMIT_USD` | Teto do que a chave da casa paga por dia (UTC), somando todos os workspaces, em dólares: `5` ou `2.50`. Valor inválido, ou zero, impede a subida. | Sem teto diário: só o crédito de cada workspace. |

Antes de ligar `DRAW_AI_DATA_POLICY`, confira no painel do OpenRouter que `DRAW_AI_MODEL` e `DRAW_AI_VISION_MODEL` têm
provedor que atende a política: sem um, a chamada à IA falha. O que a conta do OpenRouter define (política de dados,
provedores permitidos, limite de gasto da chave) vale junto com o que o pedido diz.

`DRAW_SECRET_KEY` **não é** `DRAW_SECRET`. O segundo assina a prova de senha dos links e cifra os tokens de link (seção 19); o primeiro só cifra
as chaves próprias. Cada um vem do cofre e entra por `read -rs` + stdin, nunca por uma linha de comando.
Um valor com tamanho ou caracteres errados faz o app recusar a subida e dizer qual variável está errada, sem
repetir o valor.

**Ordem de ligar (#6), depois do merge desta mudança e da imagem nova no ar:**

1. Gere `DRAW_SECRET_KEY` (`openssl rand -hex 32`), guarde no cofre e ponha no `/opt/app/.env`.
2. Ponha `OPENROUTER_API_KEY` (a chave da casa) no mesmo `.env`.
3. Recrie o app (`docker compose -f deploy/compose.yaml --env-file .env up -d draw`).
4. Entre como uma pessoa de teste: o diálogo de IA deve mostrar `US$ 1,00`, e Configurações deve ter o campo de chave.

Ligar só o passo 2 deixa as pessoas gastarem o crédito, sem poder trazer a própria chave depois. Ligar só o
passo 1 deixa a IA só para quem trouxer chave.

- **Migração:** `0022_workspace_ai_credit.sql` cria `workspace_ai_balances`, `workspace_ai_entries` e
  `workspace_ai_holds`. O crédito é dado na primeira vez que alguém do workspace abre a IA ou as Configurações
  (workspace que já existia também), nunca duas vezes. Os saldos por pessoa não são somados: as tabelas antigas
  (`ai_credit_*`) ficam sem uso, e uma imagem anterior volta a usá-las.
- **Teto por conta:** cada conta recebe o crédito uma vez, para sempre, no primeiro workspace que cria. Um segundo
  workspace, ou apagar o workspace ou a conta e criar outro, não dá crédito novo: vale a chave própria. Para isso o banco guarda, em
  `ai_grant_accounts`, um HMAC do e-mail com o `DRAW_SECRET`; o e-mail não sai dele. Trocar o `DRAW_SECRET`
  recomeça essa contagem.
- **Desligar:** quem administra o workspace desliga a IA nele em Configurações; vale também para a chave própria.
- **Razão:** os lançamentos (`workspace_ai_entries`) não se alteram: o banco recusa `UPDATE` e `DELETE`. Cada débito
  guarda o id da resposta, o modelo que respondeu, os tokens e o custo, em micro-dólares.
- **Preço:** o custo vem da resposta do OpenRouter. A tabela em `internal/ai/price.go` (muda por commit) dimensiona a
  reserva e só vale como preço quando a resposta não traz custo. Resposta sem custo de modelo fora da tabela é recusada,
  registrada no log e debita o teto reservado, nunca zero. Os preços foram lidos em 23/12/2026 na lista do próprio
  OpenRouter (`https://openrouter.ai/api/v1/models`), inclusive o preço maior a partir de 272.000 tokens de entrada.
- **Reserva:** antes da chamada, o teto do que ela pode custar: cada byte de texto conta como um token, uma imagem como
  40.000, e um PDF como tudo o que o modelo aceita de entrada (1.050.000 tokens), porque nada no arquivo limita o texto dele;
  mais a saída máxima pedida. Texto acima de 270.000 bytes é recusado antes de chamar (413); o maior pedido que o app monta
  mede 240.000. Reservas: descrição, até US$ 0,03; edição, até US$ 0,04; foto, até US$ 0,03; PDF, US$ 0,28.
- **Teto diário:** com `DRAW_AI_DAILY_LIMIT_USD`, a chamada só começa se o gasto do dia, as chamadas em andamento e a reserva
  dela couberem no teto. No teto, a IA responde 503 a quem depende do crédito, sem chamar o provedor nem mexer no saldo, e o
  log avisa uma vez por dia. Quem tem chave própria continua. Um teto abaixo de US$ 0,28 recusa todo PDF. Uma chamada que
  custe mais do que reservou debita só a reserva, mas conta inteira no dia (`house_cost_micro`). Fica de fora a chamada
  que estourou os 90 s sem resposta: o app não sabe quanto custou. O limite de gasto da chave no painel do OpenRouter cobre esse caso.
- **Quem sai no meio:** a chamada paga pela casa vai até o fim e é cobrada, mesmo que a pessoa feche a página.
- **Saldo:** uma chamada só começa se o saldo, descontadas as chamadas em andamento, cobre o teto de custo
  dela. O saldo nunca fica negativo, e a sobra pode ser menor do que uma chamada pede.
  Uma reserva de chamada que caiu no meio expira em 3 minutos.
- **Se o débito falhar** depois de a IA responder (banco fora do ar), a pessoa recebe a resposta e o erro vai ao
  log com `ai debit failed`, o id da resposta e o custo. Procure essa linha para lançar à mão.
- **Girar `DRAW_SECRET_KEY`** deixa as chaves salvas sem abrir: a próxima geração responde 409 e a pessoa salva
  a chave de novo. O app não usa o crédito da casa no lugar de uma chave própria que não abre.
- **Rollback:** tire `OPENROUTER_API_KEY` e `DRAW_SECRET_KEY` do `.env` e recrie o app. A IA fica desligada e as
  tabelas ficam como estão.

### Chave própria em vários provedores

A pessoa guarda uma chave por provedor em Configurações, "Suas chaves de IA", e escolhe qual a IA usa e com que
modelo. Os provedores são uma lista fechada no código (`internal/ai/providers.go`): OpenRouter, OpenAI,
Anthropic, Google Gemini, Groq, Mistral e DeepSeek. Ninguém digita endereço; o app só chama os endereços dessa
lista. A chave da casa e o crédito continuam no OpenRouter.

- **Saída de rede:** além de `openrouter.ai`, o app passa a chamar `api.openai.com`, `api.anthropic.com`,
  `generativelanguage.googleapis.com`, `api.groq.com`, `api.mistral.ai` e `api.deepseek.com`, por HTTPS, só
  quando alguém guarda ou usa uma chave daquele provedor.
- **Conferência da chave:** uma chamada que não gasta nada (`GET /key` no OpenRouter, a lista de modelos nos
  outros). Chave recusada não é guardada.
- **Modelo:** a lista vem do próprio provedor, pedida com a chave guardada. O OpenRouter sem modelo escolhido
  segue `DRAW_AI_MODEL` e `DRAW_AI_VISION_MODEL`, como antes; a Anthropic tem um padrão; nos demais a pessoa
  escolhe antes da primeira chamada. Com chave própria nada é debitado, então a tabela de preço não se aplica.
- **Foto e PDF:** vão para o modelo que a pessoa escolheu. Se ele não lê imagem, o provedor recusa e a tela diz
  para escolher outro.
- **Migração:** `0011_ai_providers.sql` cria `ai_provider_keys` e `ai_user_choice`, move para lá as chaves de
  `ai_user_keys` e esvazia a tabela antiga.
- **Rollback:** o binário anterior lê só `ai_user_keys`, agora vazia: quem tinha chave própria volta a gastar o
  crédito (ou recebe `402` sem saldo) até o binário novo voltar. As chaves continuam guardadas em
  `ai_provider_keys`. Uma chave salva pelo binário anterior durante o rollback fica em `ai_user_keys` e não é
  vista pelo novo: a pessoa salva de novo.
- **Segredo:** `DRAW_SECRET_KEY` cifra todas as chaves. Cada uma fica presa à pessoa e ao provedor: copiada
  para outra linha, não abre.

## 16. Menções em comentários e e-mail por SMTP (#150)

Quem escreve `@` num comentário escolhe uma pessoa do workspace na lista. Cada pessoa mencionada recebe **um aviso
por comentário**: no sino do workspace e, se o SMTP estiver ligado, por e-mail. Editar o comentário não repete o
aviso nem o e-mail. Cada pessoa liga ou desliga o aviso no app e o e-mail em Perfil. Quem abre o desenho por
link de convidado não menciona ninguém.

| Variável | Para quê | Sem ela |
|---|---|---|
| `DRAW_SMTP_HOST` | Servidor SMTP do provedor escolhido. | E-mail desligado. |
| `DRAW_SMTP_FROM` | Remetente, como `Draw <draw@seu-dominio>` ou só o endereço. | E-mail desligado. |
| `DRAW_SMTP_PORT` | `587` (STARTTLS, quando o servidor oferece) ou `465` (TLS desde o primeiro byte). | `587`. Um valor que não é porta (1 a 65535) faz o app recusar a subida. |
| `DRAW_SMTP_USER` | Usuário do SMTP. | Sem login. |
| `DRAW_SMTP_PASSWORD` | Senha do SMTP. Vem do cofre e entra por `read -rs` + stdin, nunca por uma linha de comando. | Sem login. |
| `DRAW_PUBLIC_URL` | Já existe no `.env`. Faz o link "Abrir o desenho" do e-mail. | E-mail sem link. |

**O e-mail só liga com `DRAW_SMTP_HOST` e `DRAW_SMTP_FROM`.** Sem os dois, a subida registra um aviso no log
(`e-mail das menções desligado`, com os nomes das variáveis que faltam, nunca os valores) e só vale o sino. Isso
não é erro: o app sobe e as menções funcionam. O envio **exige TLS fora da própria máquina**: na porta 465 a conexão já é TLS; nas demais, o servidor tem de
oferecer STARTTLS, e o app o usa. Se o servidor não oferece STARTTLS e não é loopback (`127.0.0.1`, `::1`), o app
recusa enviar em texto puro (nem a mensagem nem a senha saem) e o log traz `does not offer STARTTLS`. Texto puro
só vale para um SMTP na mesma máquina. O login com usuário e senha segue a mesma regra.

**Como o envio funciona:** cada menção vira uma linha em `comment_mentions`, que é também a fila. Uma rotina do
app envia fora do pedido: o comentário é salvo e a resposta volta sem esperar o SMTP. Se o envio falha, tenta de
novo depois de 1 min, 5 min, 30 min e 2 h; passadas as cinco tentativas, desiste (o aviso no sino fica). Uma
menção com mais de 72 h na fila também é descartada, e a de um desenho na lixeira espera até ele voltar
(ou até as 72 h). O e-mail leva o nome do desenho e o começo do comentário
(200 caracteres), nada mais do desenho. Ele vai como texto e como página, com as imagens dentro da mensagem. Quem estava com o e-mail desligado na hora da menção não recebe depois:
as preferências valem na hora de cada menção, e a menção feita com o SMTP desligado não é enviada quando ele liga.

**Para ligar (Bardi, depois do merge e da imagem nova no ar):**

1. Escolha o provedor SMTP e configure o domínio do remetente (SPF e DKIM) no DNS, ou o e-mail cai na caixa de spam.
2. Guarde a senha do SMTP no cofre e ponha as variáveis no `/opt/app/.env` do LXC (a senha por `read -rs`).
3. Recrie o app (`docker compose -f deploy/compose.yaml --env-file .env up -d draw`).
4. Confira no log que o aviso `e-mail das menções desligado` sumiu. Mencione uma pessoa de teste num comentário: o
   sino mostra a menção na hora e o e-mail chega em até 15 s.

- **Migração:** `0008_mentions.sql` cria `notification_prefs` e `comment_mentions` na subida. Uma imagem anterior
  ignora as tabelas.
- **Um e-mail por menção, no máximo:** se o app cair no meio de um envio, a linha fica reservada por 10 min e
  depois outra rotina a retoma. Nesse caso raro o mesmo e-mail pode sair duas vezes.
- **Ver a fila:** `SELECT email_state, count(*) FROM comment_mentions GROUP BY 1;` (`pending`, `sending`, `sent`,
  `failed`, `none`). `none` é menção sem e-mail (SMTP desligado ou pessoa que desligou).
- **Rollback:** tire as variáveis `DRAW_SMTP_*` do `.env` e recrie o app. O e-mail desliga e o sino continua.

## 17. Perfil e avatar

Cada pessoa tem um Perfil (apelido, cargo, time, sobre, fuso e avatar), aberto pelo bloco dela no pé do menu.
Não há variável nova nem mudança no proxy: as rotas (`/api/profile`, `/api/profile/avatar` e
`/api/users/{id}/avatar`) ficam atrás do login, como o resto de `/api/`.

- **Migração:** `0010_profile.sql` acrescenta colunas a `users` e cria `user_avatars`. O apelido passa a ser o
  nome mostrado (`users.name`); o nome que o login manda fica em `users.login_name`.
- **Saída de rede:** "Gravatar" e "GitHub" fazem o app buscar a foto em `gravatar.com` e em `github.com`
  (que redireciona para `avatars.githubusercontent.com`), por HTTPS, uma vez por escolha. A cópia fica no banco e
  o navegador nunca chama esses sites. Sem saída para eles, as duas opções respondem "não foi possível buscar" e
  as outras três (iniciais, desenho gerado, imagem enviada) seguem funcionando.
- **Imagem enviada:** PNG, JPEG ou WebP de até 2 MB e 12 megapixels. O servidor guarda só um PNG de 256 px que
  ele mesmo pinta; SVG e GIF são recusados.
- **Rollback:** o binário anterior funciona com o schema migrado e ignora as colunas novas. Enquanto ele roda, a
  cada login `users.name` volta a ser o nome do login; o apelido fica guardado em `users.alias` e volta a valer
  quando o binário novo sobe.

## 18. Cabeçalhos de segurança (#292)

O app manda a política de conteúdo, `Permissions-Policy`, `Cross-Origin-Opener-Policy` e HSTS. O que cada um
faz e por quê está em [Cabeçalhos de segurança](cabecalhos.md). As variáveis
entram pelo `.env` do LXC.

| Variável | Para quê | Sem ela |
|---|---|---|
| `DRAW_CSP` | `report` relata no console do navegador o que a política bloquearia; `enforce` bloqueia; `off` não manda a política. | `report`. |
| `DRAW_HSTS` | `off` deixa o HSTS para o nginx do host. | `auto`: o app manda HSTS porque `DRAW_PUBLIC_URL` é `https://`. |

Antes de passar para `enforce`:

1. **Confira o que o nginx do host já manda**, para não haver dois valores do mesmo cabeçalho. De fora do host:
   `curl -sI https://draw.oute.pro/login`. Espere uma linha de cada cabeçalho. Se `Strict-Transport-Security`
   aparecer duas vezes, defina `DRAW_HSTS=off`. Se `Content-Security-Policy` ou `Permissions-Policy` aparecerem
   duas vezes, o vhost também os manda: o navegador aplica as duas políticas juntas, e a do vhost tem de sair
   ou ser igual.
2. **Use o app no modo `report`** por alguns dias (editor, exportar, chamada, link) e leia o que os navegadores relataram:
   `docker compose -f deploy/compose.yaml --env-file .env logs --since 168h draw | grep '"csp violation"'`. Cada linha é o
   que `enforce` bloquearia, com a contagem; `extension` é extensão do navegador, não o app
   ([o que o relatório guarda](cabecalhos.md#relatórios-de-violação)). O console também mostra, com `[Report Only]`.
3. Defina `DRAW_CSP=enforce` no `.env` e rode `./ops/provision_lxc.sh --up`. Para voltar, `DRAW_CSP=report`.

O `X-Frame-Options: DENY` do vhost (seção 8) continua valendo: com ele o "código de incorporação" dos links não
abre em outro site, mesmo com `?embed=1`.

`OAUTH2_PROXY_SKIP_AUTH_ROUTES` ganha `POST=^/api/public/csp-report$`: só este endereço e só POST. Com o proxy à frente do
app, o binário anterior responde ali 404 (`{"error":"not found"}`), sem ler o corpo.

**Rollback:** o binário anterior não manda esses cabeçalhos e volta a servir o script do tema dentro da
página; nada no banco nem no proxy muda. Com `DRAW_CSP=enforce` no `.env`, o binário anterior ignora a variável.

## 19. Tokens de link fora do banco em claro (#291)

O banco guarda, de cada link de compartilhamento e de cada token de incorporação, o SHA-256 (é por ele que o app
procura) e o token cifrado com uma chave derivada do `DRAW_SECRET` (é dele que a janela **Compartilhar** tira o
endereço para copiar). De um link revogado fica só o hash. Quem tem uma cópia do banco não abre link nenhum.

A migração `0023_link_token_hash.sql` roda na subida e só amplia. **Os tokens que já existiam continuam em claro**
até o passo abaixo: a imagem anterior procura o link pela coluna `token`, e o timer de deploy pode voltar para ela.
Enquanto houver token em claro, o app avisa no log ao subir (`link tokens from before #291 are still in the clear`).

Rode depois que a imagem com a #291 estiver no ar sem problema. No LXC, em `/opt/app`:

```sh
docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps draw -links status  # conta, não grava
docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps draw -links clear   # cifra e apaga o texto claro
```

- Espere `"clear":0` e `"unreadable":0` na saída do `clear`. `sealed` é o total de links e tokens de imagem.
- O app não precisa parar, e os links continuam abrindo durante o comando. É uma transação só: se falhar, nada muda.
  Rodar de novo não faz mal.
- **A coluna `token` e este comando ficam.** Uma cópia do banco de antes do `clear` volta com os tokens em claro; depois de
  restaurá-la, rode o `clear` de novo.
- **O `clear` não alcança os backups de antes.** Quem quiser fechar também esses revoga o link e cria outro.

**Rollback:** com a imagem anterior,

- os links de antes abrem, **se o `clear` ainda não rodou**. Depois dele, rode `-links restore` com a imagem atual
  **antes** de voltar; ele escreve os tokens de volta em claro. Depois de avançar de novo, rode o `clear`.
- os links e tokens de imagem criados pela imagem nova respondem 404 e aparecem na janela Compartilhar com o endereço
  incompleto (`/s/`). Voltam a funcionar com a imagem nova, ou com o `restore` feito antes de voltar. Revogar funciona.
- um convidado com a página nova aberta fica sem a edição ao vivo ("Reconectando…") até recarregar. O salvamento
  continua; num link com senha, a página pede a senha de novo.

**Trocar o `DRAW_SECRET`** não derruba os links. Os criados antes da troca aparecem na janela sem o endereço, com um
aviso, e podem ser revogados. Para não perder os endereços: `-links restore` com o segredo antigo, troque, `-links clear`.

**Senha do link:** a prova de que a senha foi dada vale 12 horas; depois, a página pede a senha por cima do desenho. A
prova e o nome do convidado saíram do endereço da conexão ao vivo e vão no cabeçalho `Sec-WebSocket-Protocol`. Uma
página aberta desde antes do deploy continua funcionando por 24 horas, contadas da migração; depois disso, num link com
senha, ela deixa de salvar até ser recarregada.

**Logs:** o app não grava o token, e o log do oauth2-proxy não grava o endereço do pedido (`OAUTH2_PROXY_REQUEST_LOGGING_FORMAT`,
no compose). O nginx do host troca o token por `***` (papel `vhosts` do `oute-infra-ops`). Os registros de antes disso, e as
linhas de erro do nginx, ainda têm o endereço: trate esses arquivos como segredo.

## 20. Abrir o cadastro (#277, #285)

Sem este passo, só entra quem está em `emails.txt`. Abrir são duas variáveis no `.env`, nesta ordem: primeiro o **app** passa a
negar quem não é membro (`DRAW_SIGNUP=open`), depois o **login** passa a aceitar qualquer conta Google
(`DRAW_LOGIN_DOMAINS=*`). Na ordem trocada, qualquer conta viraria membro do primeiro workspace; por isso o app não
sobe com a segunda sem a primeira, e o proxy espera o app.

**Antes de começar**

- O backup do dia existe (o do banco).
- Cada pessoa de `emails.txt` que ainda não entrou no app nenhuma vez **não é membro**: com o cadastro aberto ela cai
  em "Criar workspace". Convide-a em **Membros**, ou peça que entre antes.
- No Google Cloud, a tela de consentimento do cliente OAuth do draw está como **Externo** e **Em produção**. Em
  "Teste", o Google só deixa entrar as contas cadastradas lá.
- `DRAW_PLATFORM_ADMINS` está no `.env` com o seu e-mail (seção 21): é por lá que se suspende um workspace abusivo.
- As páginas de privacidade e termos estão publicadas (seção 22).

**Uma ação por vez, no LXC, em `/opt/app`:**

1. Anote os números de hoje, na tela, como dono: **Todos os desenhos**, **Lixeira** e **Membros**.
2. No `.env`, escreva `DRAW_SIGNUP=open` e suba:

   ```sh
   docker compose -f deploy/compose.yaml --env-file .env up -d
   ```

   Espere os dois containers como `running`, e o `draw` como `healthy`, em `docker compose -f deploy/compose.yaml --env-file .env ps`.
   Entre com a sua conta: os mesmos desenhos, o mesmo papel. **Pare** se faltar algo.
3. No `.env`, escreva `DRAW_LOGIN_DOMAINS=*` e suba com o mesmo comando. O proxy é recriado e o site fica fora por
   alguns segundos. **Pare** se o `draw` não ficar `healthy`: a mensagem está em
   `docker compose -f deploy/compose.yaml --env-file .env logs --tail 20 draw`.
4. Confira de fora, sem cookie:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' https://draw.oute.pro/api/me
   ```

   Espere `401`.
5. Entre com uma conta Google que não está em `emails.txt`, numa janela anônima. Ela cai em "Criar workspace" e não
   vê nenhum desenho seu. **Pare** se vir: vá direto para a volta atrás.
6. Confira os números do passo 1 de novo: os três têm de ser iguais. A conta do passo 5 não é membro do seu workspace.

**Volta atrás:** tire `DRAW_LOGIN_DOMAINS` do `.env` e suba. A lista volta a valer para quem fizer login; confira com
a conta do passo 5, que deve receber 403. `DRAW_SIGNUP` pode continuar `open`. **Não** volte para `closed` com gente
de fora já cadastrada no login: com `closed`, quem passa pelo login entra no primeiro workspace.

Com o cadastro aberto, o app não consulta mais `emails.txt` para os tokens de API: vale o papel no workspace. A saída
de uma pessoa (seção 11) passa a ser só **Membros**, "Remover"; os tokens dela param junto.

**`emails.txt` fica, como freio.** Com o cadastro aberto ele não barra ninguém. Ele existe para fechar tudo em segundos
num abuso, com a volta atrás acima: sem ele, o proxy sem `DRAW_LOGIN_DOMAINS` não teria quem deixar entrar. Mantenha nele
os e-mails de quem precisa continuar entrando nesse caso; o seu, no mínimo.

## 21. Admin da plataforma (#283)

Em `/admin`, quem administra a plataforma lista os workspaces, busca, suspende, reativa e marca para exclusão. **Não vê
conteúdo:** as rotas só devolvem nome, endereço, dono, número de pessoas, uso, datas e estado.

| Variável | O que faz | Sem ela |
|---|---|---|
| `DRAW_PLATFORM_ADMINS` | Os e-mails do login de quem administra, separados por vírgula. Maiúsculas e espaços em volta não contam. Não é segredo, mas fica só no `/opt/app/.env`: o repositório é público. | Ninguém administra, e `/api/admin/…` responde 404 a todos. Um valor que não é e-mail faz o app recusar a subida. |

- **Não é papel de workspace.** Um admin da plataforma que não é membro recebe 404 no conteúdo, como qualquer pessoa. Um
  dono de workspace fora da lista recebe 404 em `/api/admin/…`, igual a um endereço que não existe.
- **Ligar ou mudar a lista:** edite o `.env` e recrie o container (`docker compose -f deploy/compose.yaml --env-file .env
  up -d draw`). Com o cadastro fechado, o e-mail também precisa estar em `emails.txt`.
- **Proxy:** `/admin` e `/api/admin/…` pedem login. **Não** os ponha em `OAUTH2_PROXY_SKIP_AUTH_ROUTES`.

| Ação | O que acontece na hora | Como se desfaz |
|---|---|---|
| Suspender | Os membros só leem, exportam e saem. Toda outra escrita responde 403. Links e incorporações respondem 404, tokens de API 403, a IA é recusada sem cobrar, e as conexões ao vivo caem. | Reativar. |
| Marcar para exclusão | O mesmo que o pedido do dono: o workspace some para todos e é excluído de vez em 7 dias. | Um dono o mantém, em Configurações de outro workspace ou em "Criar workspace". Se estava suspenso, volta suspenso. A tela de admin não desfaz. |

O workspace inicial (o primeiro) pode ser suspenso, mas não marcado para exclusão por aqui. Um pedido que já estava em
andamento quando a suspensão entrou termina; o que começa depois não grava. Os expurgos por idade continuam valendo no
workspace suspenso.

**Registro:** cada ação grava, na mesma transação, uma linha em `platform_events` e uma na auditoria do workspace
([Auditoria](auditoria.md#registro-da-plataforma)).

**Rollback:** a migração `0026_platform_admin.sql` só amplia. O binário anterior responde 404 (`{"error":"not found"}`) em
`/api/admin/…`, abre em `/admin` a página do app, que leva aos desenhos da pessoa, e ignora a variável. Ele **respeita** a
suspensão já feita, com três diferenças: "sair do workspace" também responde 403, uma mudança de estado feita pelo binário
novo só chega a ele em até 30 s, e um dono que cancela a exclusão de um workspace suspenso o recebe **ativo**. Confira a
lista em `/admin` depois de avançar de novo.

## 22. Privacidade, termos e security.txt (#298)

Nascem desligados: sem `DRAW_LEGAL_*`, `DRAW_PRIVACY_CONTACT` e `DRAW_SECURITY_CONTACT` no `.env`, as rotas respondem 404 e
nada é pedido a ninguém. **Leia as duas páginas antes de ligar:** a lista do que decidir, como ligar, conferir e desligar,
e o que o binário anterior responde em cada rota estão em [Privacidade, termos e security.txt](privacidade-e-termos.md).

- Configuração pela metade impede o app de subir.
- Ligar para, até o aceite do dono, os tokens de API de cada conta.
- `OAUTH2_PROXY_SKIP_AUTH_ROUTES` ganha `GET=^/privacidade$`, `GET=^/termos$` e `GET=^/\.well-known/security\.txt$`.

## 23. Integridade entre workspaces no banco (#274, #275)

A migração `0028` põe `NOT NULL` em `workspace_id` e faz toda linha que aponta para um desenho, uma coleção, um
comentário ou um token apontar também para o workspace dele: o banco recusa uma referência a algo de outro workspace.
Precisa do **Postgres 15** ou mais novo. Num banco com 5.000 desenhos, 50.000 versões e 100.000 chamadas da API levou
0,4 s (23/12/2026, Postgres 16 local), com as tabelas travadas; se não conseguir as travas em 5 s, falha sem mudar nada.

**Antes do merge**, confira se há linha que ela recusa. Rode com o `search_path` no schema do app; só lê:

```sql
SHOW server_version;
SET app.cross_workspace = 'on';
SELECT 'scenes' AS tabela, count(*) FROM scenes c LEFT JOIN collections t ON t.id = c.collection_id
  WHERE c.workspace_id IS NULL OR t.workspace_id <> c.workspace_id
UNION ALL SELECT 'collections', count(*) FROM collections WHERE workspace_id IS NULL
UNION ALL SELECT 'team_icons', count(*) FROM team_icons WHERE workspace_id IS NULL
UNION ALL SELECT 'api_tokens', count(*) FROM api_tokens WHERE workspace_id IS NULL
UNION ALL SELECT 'scene_files', count(*) FROM scene_files c JOIN scenes t ON t.id = c.scene_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'scene_versions', count(*) FROM scene_versions c JOIN scenes t ON t.id = c.scene_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'scene_doc_updates', count(*) FROM scene_doc_updates c JOIN scenes t ON t.id = c.scene_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'share_links', count(*) FROM share_links c JOIN scenes t ON t.id = c.scene_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'revoked_links', count(*) FROM revoked_links c JOIN scenes t ON t.id = c.scene_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'embed_tokens', count(*) FROM embed_tokens c JOIN scenes t ON t.id = c.scene_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'comments', count(*) FROM comments c JOIN scenes t ON t.id = c.scene_id LEFT JOIN comments p ON p.id = c.thread_id
  WHERE t.workspace_id IS DISTINCT FROM c.workspace_id OR p.workspace_id <> c.workspace_id
UNION ALL SELECT 'comment_mentions', count(*) FROM comment_mentions c JOIN scenes t ON t.id = c.scene_id JOIN comments p ON p.id = c.comment_id
  WHERE t.workspace_id IS DISTINCT FROM c.workspace_id OR p.workspace_id IS DISTINCT FROM c.workspace_id
UNION ALL SELECT 'api_calls', count(*) FROM api_calls c JOIN api_tokens t ON t.id = c.token_id WHERE t.workspace_id IS DISTINCT FROM c.workspace_id;
```

**Esperado:** tudo `0`. Com qualquer outra coisa, **pare**: a migração vai falhar na subida, com a tabela e a quantidade
no log (`0028: há linhas sem dono certo`), nada muda no banco, e o deploy volta para a imagem anterior. Ela não escolhe
um dono. Olhe as linhas (de que desenho são, de quando, quem criou) e decida:

- **Linha sem workspace** de um desenho que tem um (`scene_files`, `scene_versions`, `comments`…): é do workspace do
  desenho. Um desenho, uma coleção, um ícone ou um token sem workspace: só quem o criou sabe; ponha o workspace certo ou apague.
- **Linha de um workspace num desenho de outro:** não é uma linha legítima. Um link, um token de incorporação ou uma
  imagem assim se apaga. Antes de apagar, anote quem criou e quando, e trate como incidente.
- **Desenho numa coleção de outro workspace:** tire-o da coleção (`collection_id = NULL`).

**Voltar atrás:** quando a `0028` saiu, a imagem anterior a ela funcionava com o schema novo (ensaiado: criar, editar, compartilhar, comentar,
convidar, excluir desenho, conta e workspace), e uma referência a algo de outro workspace respondia 404 nela também.
Desde a `0032` essa imagem não funciona mais (ver abaixo).

**`users.role` saiu** na migração `0032_drop_users_role.sql`: o papel é o de `memberships`, e quem está em
`DRAW_ADMIN_EMAILS` vira admin do primeiro workspace a cada login, se for membro dele. A volta atrás de uma versão continua
funcionando. Uma imagem de antes da migração 0028 cita a coluna e não funciona mais com este banco.

## 24. Prova de que o pedido passou pelo login (#297)

O app acredita no `X-Forwarded-Email`. Até aqui, o que impedia outro de escrevê-lo era só a rede: a porta do app não é
publicada, e o nginx limpa o cabeçalho. Com `DRAW_PROXY_SECRET`, o oauth2-proxy manda junto, em todo pedido de quem fez
login, uma credencial `Authorization: Basic` com o segredo, e o app recusa (401) um e-mail que venha sem ela.

| Variável | O que faz | Sem ela |
|---|---|---|
| `DRAW_PROXY_SECRET` | O segredo entre o proxy e o app, com 32 caracteres ou mais. É um só no `.env`: o compose o entrega aos dois. | Tudo como antes, com um aviso no log do app ao subir. |

- **Não muda:** home, `/login`, links, API de agentes e MCP com token, conexão ao vivo.
- Com o segredo, o compose passa `OAUTH2_PROXY_SKIP_AUTH_STRIP_HEADERS` para `false`. Com `true`, o proxy apagaria também
  o `Authorization: Bearer` dos agentes. O proxy então acrescenta o e-mail dele ao que o cliente mandou, e o app recusa um
  e-mail que não venha sozinho. O nginx continua limpando esse cabeçalho.
- Ensaiado em 23/12/2026 com o oauth2-proxy v7.15.4 e um provedor de login falso: login completo, rotas sem login, Bearer
  em `/api/v1` e `/mcp`, WebSocket, e o pedido direto ao app com o e-mail forjado, que responde 401.

**Ligar, uma ação por vez, no LXC, em `/opt/app`, com a imagem que traz esta seção já no ar:**

1. Gere o segredo (`openssl rand -hex 32`, outro valor que os demais) e guarde no cofre.
2. Ponha-o no `.env`, colando o valor quando o cursor parar (ele não aparece):

   ```sh
   read -rs S && printf 'DRAW_PROXY_SECRET=%s\n' "$S" | tee -a .env >/dev/null; unset S
   ```

   Confira sem mostrar o valor: `grep -c '^DRAW_PROXY_SECRET=.\{32,\}$' .env` responde `1`. **Pare** se não.
3. Recrie os dois containers. O site fica fora por alguns segundos:

   ```sh
   docker compose -f deploy/compose.yaml --env-file .env up -d
   ```

   Espere o `draw` como `healthy` e o `oauth2-proxy` como `running`.
4. No navegador, recarregue o Draw com a sua sessão: os desenhos aparecem, e um desenho aberto em duas abas mostra o cursor
   de uma na outra. **Pare** se pedir login de novo sem parar, e vá para a volta atrás.
5. Confira que a prova é exigida, com um pedido direto ao app, de dentro do LXC:

   ```sh
   IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' draw-draw-1)
   curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Forwarded-Email: ninguem@exemplo.test' "http://$IP:8080/api/me"
   ```

   Espere `401`. `200` quer dizer que o app subiu sem o segredo.
6. Se há agente com token, faça uma chamada dele a `/api/v1/me`: `200`.

**Volta atrás:** apague a linha `DRAW_PROXY_SECRET` do `.env` e repita o passo 3. Ninguém precisa entrar de novo.

**Se todos receberem 401** com o log do app dizendo `identity header without the proof of the login proxy`: os dois containers
estão com valores diferentes, ou outro proxy na frente está mandando um `X-Forwarded-Email`. O healthcheck não vê isso.

**Binário anterior com o segredo no `.env`:** ignora a variável e a credencial, e o login funciona. Duas diferenças enquanto
durar: um pedido de agente que leve o token e a sessão do navegador juntos recebe 401, e se o nginx deixasse passar um
`X-Forwarded-Email` do cliente, a pessoa entraria numa conta nova com os dois endereços no nome, nunca na conta de outra.

## 25. Firewall do LXC, cookie `__Host-`, TLS do banco e teto de memória (#297)

Quatro mudanças independentes, todas desligadas até você ligar. Uma por dia, nesta ordem, com o monitor aberto.

| Variável | Onde | O que faz | Sem ela |
|---|---|---|---|
| `LXC_FIREWALL` | na linha do `ops/provision_lxc.sh`, no Mac | `ports`, `observe` ou `strict` | o LXC fica com o firewall que tem |
| `DRAW_COOKIE_NAME` | `.env` | nome do cookie da sessão | `_oute_draw`, como hoje |
| `sslmode` em `DRAW_DATABASE_URL` | `.env` | exige TLS até o banco | TLS só se o servidor oferecer, com aviso no log |
| `DRAW_MEM_LIMIT` | `.env` | teto de memória do container do app | sem teto |

### Firewall

| | `ports` (hoje) | `strict` |
|---|---|---|
| Porta do app | só o host e o monitor, em IPv4 | igual, e nada novo entra por IPv6 |
| Entrada no LXC | tudo | SSH vindo do host, ping do host e do monitor, DHCP e RA; o resto cai |
| Saída, do LXC e dos containers | tudo | rede interna: só o banco e o DNS do host. Internet: DNS, HTTPS (443), SMTP (465 e 587) e ping; a porta 80 só para o LXC, pelos pacotes do sistema |

- "Rede interna" são as faixas privadas, a da VPN, a de metadados e as de multicast, em IPv4 e IPv6.
- `observe` barra só o que o `ports` já barra. O que o `strict` barraria passa, mas fica numa lista, por um dia.
- Rodar o script inteiro, sem `LXC_FIREWALL`, mantém o modo que o LXC tem.
- Uma conexão aberta antes da mudança continua até fechar. A regra vale para as novas.
- `--firewall` mexe só no firewall. Antes e depois ele confere, no LXC, DNS, o registro de imagens e o banco, e, do host, o
  `/ping` do app. Se algo respondia e deixou de responder, ele volta sozinho ao firewall anterior e termina com `[ERROR]`.
- O endereço IPv6 do DNS do host é descoberto no LXC. O SMTP em outra porta entra com `EGRESS_TCP=443,465,587,2525`
  (sem espaços) em `ops/local.env`.
- Ensaio, sem tocar em servidor: `sudo ./ops/firewall_rehearsal.sh`, num Linux com `iproute2`, `nftables` e `python3`. Rodado
  em 23/12/2026, em IPv4 e IPv6, e à parte com um Docker de verdade, em IPv4. Num LXC, ainda não.

**Ligar, uma ação por vez, no Mac, na raiz deste repositório atualizado na `main`. É mudança em produção:**

1. Deixe pronta, em outra janela do terminal, a volta atrás. Ela não depende da rede do LXC, porque entra pelo host:

   ```sh
   LXC_FIREWALL=ports ./ops/provision_lxc.sh --firewall
   ```

   Não rode ainda.
2. Veja o que será aplicado. Este comando não alcança nada:

   ```sh
   LXC_FIREWALL=strict ./ops/provision_lxc.sh --print-firewall
   ```

   Confira os endereços do host, do monitor e do banco e a porta do banco. **Pare** se algum estiver errado.
3. Observe por um dia inteiro, com uso normal:

   ```sh
   LXC_FIREWALL=observe ./ops/provision_lxc.sh --firewall
   ```

   Espere `[ok]   firewall applied and persisted (/etc/nftables.conf); still answering: dns registry database app`.
   **Pare** se faltar uma das quatro palavras: ela já não respondia antes, e o `strict` não teria como conferi-la.
4. Durante o dia, use o que sai para fora: entre com uma conta, gere um diagrama com a IA, mencione alguém num comentário
   (se o e-mail está ligado) e deixe passar um deploy.
5. Leia a lista do que o `strict` barraria. Cada item é origem, destino, protocolo (`6` ou `tcp`, `17` ou `udp`) e porta:

   ```sh
   ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- nft list set inet oute_draw cut4"
   ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- nft list set inet oute_draw cut6"
   ```

   Vazia, ou só com multicast (destinos `224.` a `239.`, `255.255.255.255` e `ff02::`) e tentativas de vizinhos: siga.
   **Pare** se houver um destino que o app usa: a regra nova entra em `ops/provision_lxc.sh`, por PR.
6. Ligue:

   ```sh
   LXC_FIREWALL=strict ./ops/provision_lxc.sh --firewall
   ```

   Espere a mesma linha `[ok]` do passo 3. Com `[ERROR] these answered before the change and not after`, o firewall
   anterior já voltou: **pare** e leia a lista do passo 5.
7. Recrie os containers, para as conexões de antes não esconderem um corte. O site fica fora por alguns segundos:

   ```sh
   ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- bash -c 'cd /opt/app && docker compose -f deploy/compose.yaml --env-file .env up -d --force-recreate --wait'"
   ```

   Espere os dois containers como `Healthy` ou `Started`. **Volte atrás** se o `draw` não ficar `Healthy`: ele não alcança o banco.
8. Repita o passo 4, saindo e entrando de novo com a sua conta. **Volte atrás** se o login ou a IA falhar.
9. No monitor, o teste de porta do LXC, o `oute-draw-deploy` e o do `/ping` continuam verdes por 15 minutos.
   **Volte atrás** se um ficar vermelho.
10. Reinicie o LXC, fora do horário de uso, para conferir que o firewall volta sozinho:

    ```sh
    ssh "$OUTE_HOST" "lxc restart $LXC_NAME"
    ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- grep mode: /etc/nftables.conf"
    ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- nft list chain inet oute_draw cut"
    ```

    Espere `# mode: strict` e uma linha `counter packets … drop`, e o site de volta em até dois minutos.

**Volta atrás:** o comando do passo 1. **Se o firewall cortar demais e o script não terminar**, do host, que não passa pela
rede do LXC:

```sh
ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- cp /etc/nftables.conf.prev /etc/nftables.conf"
ssh "$OUTE_HOST" "lxc exec $LXC_NAME -- nft -f /etc/nftables.conf"
```

O `.prev` é o firewall de antes da **última** aplicação. Se ele também cortar, `nft delete table inet oute_draw` no LXC tira tudo, inclusive a proteção da porta do app: rode logo em seguida o comando do passo 1.

**Nunca** use `systemctl restart nftables` nem `nft flush ruleset` no LXC: os dois apagam também as regras do Docker, e o
site cai até o Docker reiniciar.

### Cookie `__Host-`

Com esse prefixo o navegador só aceita o cookie por HTTPS, deste endereço exato e para o site inteiro. O nome novo **desloga
todos uma vez**; os desenhos não mudam. O app não lê o cookie: só o proxy.

1. Avise quem usa. No LXC, em `/opt/app`, escreva no `.env`: `DRAW_COOKIE_NAME=__Host-oute_draw`.
2. Suba (`docker compose -f deploy/compose.yaml --env-file .env up -d`). O site fica fora por alguns segundos.
3. Recarregue o Draw: aparece a home sem sessão. Entre. Nas ferramentas do navegador, os cookies são `__Host-oute_draw`, ou
   `__Host-oute_draw_0`, `_1`…, com `Secure` e `Path` `/`. **Volte atrás** se o login ficar em volta sem entrar.
4. Clique em **Sair** e recarregue: a home sem sessão.

**Volta atrás:** apague a linha do `.env` e suba. Os cookies antigos ainda estão nos navegadores e voltam a valer até
completarem sete dias, inclusive o de quem clicou em **Sair** depois da troca. Para que não voltem, troque também o
`OAUTH2_PROXY_COOKIE_SECRET`.

### TLS até o banco

Sem `sslmode` na URL, o app tenta TLS e, se o servidor não tem, segue sem, em silêncio. Agora ele avisa no log ao subir:
`the connection to the database has no TLS`. Ele não deixa de subir por isso.

A decisão é `sslmode=require`, assim que o servidor tiver TLS: a conexão nunca volta a ser em claro. O `require` não confere
**quem** é o servidor; isso é o `verify-full`, que pede o certificado da autoridade dentro do container (`sslrootcert`) e fica
para depois. Ligar o TLS no servidor é trabalho do repositório do banco.

1. Veja se o aviso aparece, no LXC, em `/opt/app`:

   ```sh
   docker compose -f deploy/compose.yaml --env-file .env logs draw | grep -c 'database has no TLS'
   ```

   `0`, com o app já nesta imagem: o TLS já está em uso, siga. `1` ou mais: **pare**, o servidor não tem TLS, e com
   `require` o app não subiria.
2. No `.env`, acrescente `?sslmode=require` ao fim de `DRAW_DATABASE_URL` (`&sslmode=require`, se já houver `?`). Edite no
   LXC, sem colar a URL em outro lugar: ela tem a senha.
3. Suba e espere o `draw` como `healthy`. **Volte atrás** se o log disser `server refused TLS connection`.

**Volta atrás:** tire o trecho e suba.

### Teto de memória do app

O app não tem teto porque o consumo no LXC não foi medido. O que se sabe: o interpretador de diagramas roda num processo
filho, dentro do **mesmo container**, que pode chegar a 672 MiB sozinho ([limites](limites.md)). A imagem PNG de um desenho
(#367) é pintada por outro processo filho, um de cada vez, que pode chegar a 320 MiB; os dois ao mesmo tempo somam 992 MiB. O LXC
inteiro tem 512 MiB. Um teto abaixo de 992 MiB mais o do servidor recusa diagramas e imagens grandes que hoje passariam, e um teto
acima do LXC não protege nada. Cada filho se oferece ao kernel como o primeiro a sair quando falta memória, antes do servidor.

1. Meça por uma semana, uma vez por dia e logo depois de gerar um diagrama grande, no LXC:

   ```sh
   docker stats --no-stream
   C=$(docker inspect -f '{{.Id}}' draw-draw-1)
   cat /sys/fs/cgroup/system.slice/docker-$C.scope/memory.peak
   free -m
   ```

   O caminho do `memory.peak` é o do Docker com systemd; se não existir, `find /sys/fs/cgroup -name "docker-$C*"` acha a pasta.
   O `memory.peak`, em bytes, é o pico desde que o container subiu, e inclui os filhos. Anote também o uso sem ninguém: é a base.
2. Escolha: **base + 992 MiB + 10%**, arredondado para cima em 64 MiB. Com base de 100 MiB, `1216m`. O LXC precisa do teto,
   dos 192 MiB do proxy e de uns 150 MiB para o sistema e o Docker: nesse exemplo, `1600MiB`.
3. **Pare** se o host não tem essa folga: `./ops/provision_lxc.sh --check` mostra a memória disponível.
4. Suba o LXC primeiro, do Mac, sem reiniciar: `ssh "$OUTE_HOST" "lxc config set $LXC_NAME limits.memory=1600MiB"`. No mesmo dia, ponha
   `LXC_MEM=1600MiB` em `ops/local.env`; sem isso, a próxima execução completa do script volta para 512 MiB.
5. No `.env`, `DRAW_MEM_LIMIT=1216m`, e suba. Confira: `docker inspect -f '{{.HostConfig.Memory}}' draw-draw-1` diz `1275068416`.
6. Gere o maior diagrama do passo 1. **Volte atrás** se ele for recusado por memória, ou se
   `docker inspect -f '{{.RestartCount}}' draw-draw-1` passar de `0`.

**Volta atrás:** apague a linha `DRAW_MEM_LIMIT` do `.env` e suba. Vazia vale o mesmo que ausente.

## 26. Conectar por OAuth (mudança do proxy, #366)

> **O merge abre estas rotas em produção sem outro passo**, como na seção 14: o timer atualiza o compose e a
> imagem, e recria o `oauth2-proxy` quando o compose muda.

`OAUTH2_PROXY_SKIP_AUTH_ROUTES` ganha:

| Rota | Método | O que responde sem login |
|---|---|---|
| `/.well-known/oauth-protected-resource` e `…/mcp` | GET | Um documento fixo: o endereço de `/mcp` e o do servidor de autorização |
| `/.well-known/oauth-authorization-server` | GET | Um documento fixo: os endereços abaixo e o que o servidor aceita |
| `/api/public/oauth/register` | POST | Registra um cliente: guarda o nome e os endereços de retorno que ele informou |
| `/api/public/oauth/token` | POST | Troca um código ou um token de renovação por um token; sem um deles, `400` |
| `/api/public/oauth/revoke` | POST | Encerra a conexão do token apresentado; responde `200` sempre |

`/oauth/authorize`, a tela em que a pessoa autoriza, e `/api/oauth/…`, o que ela chama, **pedem login** e não
entram na lista. `/oauth/` não é `/oauth2/`, que é do proxy.

- **Ordem:** com o compose novo e a imagem antiga, os dois documentos devolvem a casca pública do app (HTML, `200`),
  e os três `POST` respondem `404` com `{"error":"not found"}`. Nenhum dado fica exposto, e um cliente só deixa de
  conseguir conectar. Com a imagem nova e o compose antigo, o proxy manda o cliente para o login: também não conecta.
- **`DRAW_PUBLIC_URL` é o endereço que os documentos anunciam.** O compose já o exige. Se o vhost muda, muda junto.
- **Migração:** `0033_oauth.sql` cria `oauth_clients` e `oauth_codes` e acrescenta quatro colunas vazias a
  `api_tokens`. Uma imagem anterior ignora as tabelas e as colunas. **Volta atrás:** a imagem anterior não conhece
  o vencimento do token de acesso, então um token emitido por OAuth passaria a valer, nela, até a conexão vencer
  (90 dias). Antes de voltar a imagem, revogue as conexões:
  `UPDATE api_tokens SET revoked_at = now() WHERE client_id IS NOT NULL AND revoked_at IS NULL;`
- **Limpeza:** o mesmo laço diário das outras apaga os códigos vencidos e os clientes que ninguém usa.
- **O vhost** tem de entregar ao app os caminhos `/.well-known/oauth-…` e `/oauth/authorize` como entrega os
  outros. Se o nginx do host responde `/.well-known/` por conta própria (ACME), confira.

Conferência, de fora e sem cookie:

```sh
curl -s https://draw.oute.pro/.well-known/oauth-protected-resource            # JSON com "resource"
curl -s https://draw.oute.pro/.well-known/oauth-authorization-server          # JSON com "issuer"
curl -si -X POST https://draw.oute.pro/mcp | grep -i www-authenticate         # traz resource_metadata=
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://draw.oute.pro/api/public/oauth/token   # 400
curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' "https://draw.oute.pro/api/oauth/request"  # 401
```

## 27. Texto para agentes sem MCP (mudança do proxy, #370)

`OAUTH2_PROXY_SKIP_AUTH_ROUTES` ganha `GET=^/llms\.txt$`: um texto fixo, o mesmo para todos, com o endereço de `DRAW_PUBLIC_URL`.
Não lê a sessão nem devolve nada do pedido. **Ordem:** com o compose novo e a imagem antiga, responde `404 page not found`.

```sh
curl -s https://draw.oute.pro/llms.txt | head -1   # "# Draw"
```

# Auditoria e registro de acesso

O app guarda dois registros, por 6 meses cada um (#296). São coisas diferentes, com leitores diferentes. Há ainda o
[registro da plataforma](#registro-da-plataforma), do que os admins da plataforma fazem (#283).

| | Auditoria (`audit_events`) | Registro de acesso (`access_log`) |
|---|---|---|
| Diz | quem fez o quê, em que alvo, de que IP e quando | que conta, ou que link, usou o app, de que IP e em que data e hora |
| Para | dono e admin do workspace | ordem judicial (Marco Civil da Internet, art. 15) |
| Quem lê | dono e admin, em `/w/<slug>/auditoria` | nenhuma tela e nenhuma rota; só quem opera o servidor |
| Sai | aos 6 meses, ou com o workspace | aos 6 meses |

O código está em `internal/server/audit.go`, `internal/server/access.go` e `internal/store/audit.go`; as tabelas, na
migração `0025_audit.sql`.

## Auditoria

**Ações que deixam linha:** desenho para a lixeira, restaurado e excluído de vez (também quando é um agente, por token: a autora é a pessoa dona do token, e o detalhe traz `via` e o id do token); versão restaurada e excluída;
comentário, coleção, ícone, estilo e modelo do time excluídos; link e incorporação criados e revogados; convite criado, cancelado e aceito;
papel mudado, pessoa removida, saída; token de API criado e revogado; chave de IA salva e excluída; IA ligada e
desligada; workspace criado, com o nome mudado, exportado, exclusão pedida e cancelada; conta excluída.

**O que a plataforma fez com o workspace** também aparece: suspenso, reativado, marcado para exclusão. Nessas linhas quem
fez é "Plataforma", sem nome, e-mail, IP nem motivo.

A lista é a tabela `auditRules`. Uma rota nova que escreve, ou que exporta, entra nela ou em `notAudited`, com o
motivo; `TestEveryWriteIsAuditedOrSaysWhyNot` percorre as rotas e falha enquanto isso não for feito.

- **Filtros da tela:** por ação, por pessoa e por período, aplicados no servidor sobre o registro inteiro, página a
  página (#497): `?action=`, `?actor=` (o id da conta), `?from=` e `?to=` (RFC 3339, do ano 2000 ao 9999
  em UTC; `from` entra, `to` fica de fora). Ação que não está na lista, id ou data fora do formato respondem 400. A
  tela mantém o período dentro dessa faixa em qualquer fuso: o que ela pede o servidor aceita, e um teste dos dois
  lados confere (`web/test/support/list-requests.txt`). "Pessoa" oferece os membros e todos os que
  têm linhas no registro, mesmo tendo saído; a primeira página os traz em `people`. As linhas da plataforma e as de
  uma conta excluída não têm pessoa a escolher.
- **Quando grava:** depois que o pedido deu certo. Se a gravação falhar, o que foi feito fica feito e o log do app
  leva uma linha `audit` com a ação, o workspace e a pessoa. Procure por ela.
- **Exportação do workspace:** deixa linha mesmo se o download for cortado no meio, porque dados já saíram. Baixar os
  próprios dados (Perfil) não deixa.
- **O que não guarda:** nome, e-mail, título ou conteúdo de desenho, token. Os nomes que a tela mostra são lidos na
  hora. Um desenho excluído de vez aparece pelo começo do id, e uma conta excluída como "Pessoa removida". O IP fica.
- **Convite:** guarda o papel oferecido, não o e-mail convidado.
- **O que o convidado de um link faz** não entra: não há conta. O acesso dele está no registro de acesso, com o id do
  link, que é o `link` do detalhe em "Criou um link".
- **O que um agente faz por token** está em `api_calls` (tela Tokens de API), por 90 dias. Exceção: mandar um desenho para a lixeira, restaurá-lo e apagá-lo de vez (`scene.trashed`, `scene.restored`, `scene.purged`) também deixam linha aqui, com a pessoa dona do token como autora e `via: api` no detalhe; a tela mostra "por agente (token de API)".
- **Exportar pelo editor** acontece no navegador, sem passar pelo servidor: não deixa linha.
- **Só cresce:** o banco recusa `UPDATE`, `DELETE` e `TRUNCATE`. As exceções são o workspace apagado (leva as linhas
  dele), a conta excluída (a linha deixa de citá-la) e o expurgo. O papel do app é dono da tabela e poderia tirar o
  gatilho: ele protege de erro e de uma falha no app, não de quem administra o banco.

## Registro de acesso

Uma linha por conta e IP em cada hora, com a data e a hora do primeiro pedido dessa hora. Entram o acesso pelo
navegador, o acesso por token de API (da conta dona do token) e o acesso por link (com o id do link, sem conta).

- **A conta** é um HMAC do e-mail com o `DRAW_SECRET`, o mesmo de `ai_grant_accounts`. Não se tira o e-mail dele, e
  ele continua valendo depois que a pessoa exclui a conta.
- **Trocar o `DRAW_SECRET`** faz as linhas antigas só serem encontradas com o segredo antigo. Guarde o antigo no
  cofre por 6 meses depois da troca.
- **IP:** o endereço do visitante, inteiro, lido como em [Limites](limites.md) (`DRAW_TRUSTED_PROXIES`). O que o
  visitante escreve no `X-Forwarded-For` é ignorado. De uma mesma rede IPv6 (`/64`) entram até 32 endereços por conta,
  ou link, e hora; daí em diante uma linha com a rede inteira vale pelos outros.
- **Uma conexão ao vivo** aberta por horas aparece na hora em que abriu e nas dos outros pedidos da pessoa.
- **Se a gravação falhar**, o pedido segue, o log leva uma linha `access log` e o app tenta de novo 30 s depois.
- **A porta de origem não é guardada:** o app, atrás dos proxies, não a recebe.

### Atender uma ordem

Só se entrega registro de acesso com ordem judicial (art. 15, § 3º, e art. 22). Confira na ordem o e-mail e o período.

1. No LXC, em `/opt/app`, rode o comando abaixo. Ele fica esperando: digite o e-mail e tecle Enter. O e-mail não vai na
   linha de comando, para não ficar no histórico.

    ```
    docker compose -f deploy/compose.yaml --env-file .env run --rm --no-deps -T draw -access-log
    ```

    A saída é um CSV `data_hora_utc,ip`, com tudo o que há dessa conta. Só o cabeçalho quer dizer que não há registro.
    Uma linha de log com `fatal` quer dizer **pare**: o comando não rodou.

2. Recorte o período pedido. As horas estão em UTC; o horário de Brasília é UTC−3.

**De um link:** o id do link está no detalhe da auditoria do workspace. Consulte `access_log` por `link_id`.

**De um IP para a conta:** a linha não diz o e-mail. O que dá para fazer é rodar o comando para cada conta que ainda
existe e procurar o IP. Uma conta já excluída só é encontrada por quem já sabe o e-mail dela.

**Pedido para guardar por mais tempo** (art. 15, § 2º): o expurgo não tem exceção por conta. Rode o comando antes de a
linha completar 6 meses e guarde a saída em sigilo.

## Registro da plataforma

Cada ação de um [admin da plataforma](deploy.md#21-admin-da-plataforma-283) grava uma linha em `platform_events`: o e-mail
do admin, a ação, o id e o endereço do workspace, quando e o motivo, se foi escrito. A linha entra na mesma transação da
mudança: sem registro, não há ação.

- **Só cresce, e não tem prazo:** o banco recusa `UPDATE`, `DELETE` e `TRUNCATE`, sem exceção. A linha fica depois de o
  workspace ser excluído e depois de o admin excluir a própria conta (o e-mail dele continua nela).
- **Quem lê:** nenhuma tela e nenhuma rota; só quem opera o servidor, com uma consulta como
  `SELECT created_at, admin_email, action, target_slug, reason FROM platform_events ORDER BY created_at DESC LIMIT 50`.
- **O motivo é texto livre** (até 300 caracteres): não escreva nele dado de cliente.

## Prazo

O expurgo roda ao subir o app e a cada 24 h, junto com os outros (`PruneTrails`), e apaga o que passou de 6 meses. O banco
recusa apagar o que é mais novo. O log leva `pruned audit and access log`, com as quantidades. Os backups do banco têm o
prazo deles, que não é este.

## Custo medido

Em 23/12/2026, com Postgres 16 na mesma máquina e `fsync` ligado
(`DRAW_MEASURE=1 go test -count=1 -run MeasureTheTrails -v ./internal/server/`):

| O quê | Tempo |
|---|---|
| Conferir em memória que o acesso já está gravado, a cada pedido | 0,3 µs |
| `GET /api/me` com o acesso já gravado na hora | 0,14 ms |
| `GET /api/me` que grava o acesso (o primeiro da hora) | 0,72 a 0,85 ms |
| Uma página da auditoria com 100 mil eventos, a primeira ou uma das últimas | 1,1 a 1,2 ms |
| Expurgo de 100 mil eventos | 0,2 s |

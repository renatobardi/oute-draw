# Retenção e exclusão de dados

O que o Draw guarda, por quanto tempo e como sai (#284). Vale para o banco do app. Os backups são outro assunto: veja
[Backups](#backups).

## O que se guarda

| Dado | Tabela | Fica até |
|---|---|---|
| Desenho, imagens e documento | `scenes`, `scene_files`, `scene_doc_updates` | alguém excluir de vez, ou o workspace ser excluído |
| Imagem que o desenho não usa mais | `scene_files` (`unused_since`) | até o desenho sair, ou o prazo de `DRAW_RETENTION_UNUSED_IMAGES_DAYS` sem uso ([abaixo](#imagens-sem-uso)) |
| Desenho na lixeira | `scenes` (`deleted_at`) | alguém excluir de vez, ou o prazo da lixeira, **se ligado** |
| Versão automática | `scene_versions` (`auto`) | sair das 100 mais novas do desenho, ou o prazo, **se ligado** |
| Versão com nome | `scene_versions` | alguém excluir; nunca sai por idade |
| Comentário e menção | `comments`, `comment_mentions` | alguém excluir, ou o desenho sair |
| Link e token de incorporação | `share_links`, `embed_tokens` | alguém revogar, ou o desenho sair. Um link vencido fica na lista até ser revogado |
| Registro de link revogado | `revoked_links` | o desenho sair, ou o prazo, **se ligado** |
| Convite | `invites` | ser aceito, cancelado ou vencer (7 dias): os vencidos saem uma vez por dia |
| Token de API | `api_tokens` | a pessoa excluir a conta, ou o workspace ser excluído. Sair do workspace revoga o token; revogado ou vencido, a linha (sem o segredo) fica |
| Cliente OAuth (nome e endereços de retorno que o próprio cliente informou) | `oauth_clients` | 1 dia sem ninguém autorizar; 30 dias sem nenhuma conexão. Enquanto houver linha de conexão dele, mesmo revogada, fica |
| Código de autorização OAuth (só o hash) | `oauth_codes` | 1 hora depois de vencer; vale 2 minutos |
| Chamadas da API | `api_calls` | 90 dias |
| Auditoria do workspace | `audit_events` | 6 meses, ou o workspace ser excluído ([auditoria](auditoria.md)) |
| Registro de acesso: conta (HMAC do e-mail) ou link, IP, data e hora | `access_log` | 6 meses, mesmo depois de a conta sair |
| Registro da plataforma: o que os admins da plataforma fazem | `platform_events` | **não sai** |
| Ícones, estilos do time (a lista e o padrão) e presets de IA | `team_icons`, `team_styles`, `team_style` | alguém excluir, ou o workspace ser excluído. Excluir um estilo em uso não apaga desenho: ele volta a seguir o padrão |
| Modelos do time: elementos, código e imagens do desenho em que foram salvos (sem comentário, histórico nem link) | `team_templates`, `team_template_files` | quem criou ou um admin excluir, ou o workspace ser excluído. Excluir um modelo não apaga desenho feito a partir dele: o desenho é uma cópia |
| Crédito e uso de IA | `workspace_ai_*` | o workspace ser excluído. O texto dos pedidos não é guardado |
| Conta, perfil, avatar, biblioteca pessoal e preferências | `users`, `user_avatars`, `notification_prefs` | a pessoa excluir a conta |
| Aceite dos termos: versão, data e resumo do texto | `legal_acceptances` | a pessoa excluir a conta ([por quê](privacidade-e-termos.md#o-aceite)) |
| Chave de IA da pessoa, cifrada | `ai_provider_keys`, `ai_user_choice` | a pessoa excluir a chave ou a conta |
| Saldo de IA por pessoa, sem uso | `ai_credit_*` | a pessoa excluir a conta; as tabelas saem numa migração futura |
| Marca de crédito já recebido | `ai_grant_accounts` | **não sai** (abaixo) |

`ai_grant_accounts` (migração 0022) guarda, para cada workspace criado com crédito de IA, um HMAC do e-mail de quem o
criou, feito com o `DRAW_SECRET`, e a data. Existe para que criar, excluir e recriar workspaces não renda crédito sem
fim, e por isso fica depois de o workspace e a conta saírem. Não há nome nem endereço ali, e do HMAC não se volta ao
e-mail; quem tem o `DRAW_SECRET` e um e-mail consegue conferir se ele está na tabela. Trocar o `DRAW_SECRET` desfaz a
ligação. Não há prazo definido para essas linhas.

O log do processo cita ids, nunca e-mail nem conteúdo, nos eventos de exclusão e de exportação. A retenção do log é da máquina.

## Expurgo por idade

Uma tarefa do próprio app roda ao subir e a cada 24 h. Convites vencidos, chamadas da API, auditoria e registro de acesso com mais de 6 meses e workspaces em exclusão
saem sempre. Os quatro prazos abaixo **nascem desligados** (`0` = nunca), porque ligá-los apaga dado que já existe:

| Variável | O que apaga | Sugerido |
|---|---|---|
| `DRAW_RETENTION_TRASH_DAYS` | o desenho que está na lixeira há mais que isso, com tudo o que é dele | 30 |
| `DRAW_RETENTION_AUTO_VERSIONS_DAYS` | versões automáticas mais velhas que isso; as com nome ficam | 90 |
| `DRAW_RETENTION_REVOKED_LINKS_DAYS` | o registro da revogação. O link continua sem abrir; a página só deixa de dizer que ele foi revogado | 180 |
| `DRAW_RETENTION_UNUSED_IMAGES_DAYS` | a imagem que nenhum elemento e nenhuma versão usa mais, e o espaço dela na cota | 7 |

O valor é um número de dias entre 0 e 3650; outra coisa impede o app de subir. O prazo vale para todos os workspaces.
Com os dois primeiros ligados, a Lixeira e o Histórico dizem o prazo a quem usa; desligados, a Lixeira diz que o
desenho fica até alguém excluir.

**Para ligar:**

1. Avise as pessoas: o que já passou do prazo sai logo na primeira subida, sem volta pelo app.
2. Veja quanto sairia (o papel do app só enxerga as linhas depois do `SET`):

    ```sql
    SET app.cross_workspace = 'on';
    SELECT count(*) FROM scenes WHERE deleted_at <= now() - interval '30 days';
    SELECT count(*) FROM scene_versions WHERE auto AND created_at <= now() - interval '90 days';
    SELECT count(*) FROM revoked_links WHERE revoked_at <= now() - interval '180 days';
    ```

3. Ponha a variável no `/opt/app/.env` e suba o app de novo. O log diz `purged by retention`, com as quantidades.

Para desligar, volte a `0`. O que saiu não volta.

## Imagens sem uso

Uma imagem apagada do desenho continua guardada e conta na cota. Com `DRAW_RETENTION_UNUSED_IMAGES_DAYS` ligada, a tarefa diária marca a que nenhum elemento vivo do
desenho usa, nem nenhuma versão do histórico, com nome ou automática; se, passado o prazo, ela continua sem uso, sai, e a
cota acompanha. O log diz `pruned unused images`, com a quantidade e os bytes.

- **Não sai:** a imagem em uso, por mais velha que seja; a de um desenho na lixeira que o desenho usa; a que só uma versão
  usa; a que chegou antes do elemento dela. O documento não guarda imagem: a figura aponta para elementos do desenho.
- Usar de novo (desfazer, restaurar uma versão, enviar outra vez) recomeça a contagem.
- Uma aba aberta há mais tempo que o prazo pode desfazer a exclusão de uma imagem que já saiu: ao salvar, o servidor diz quais
  faltam (`missingFiles`) e o editor as envia de novo. Uma aba aberta antes desta versão do app não envia: recarregue.

## Excluir um workspace

Um dono pede em **Configurações**, digitando o endereço. Na hora o workspace deixa de existir para todos: telas, links,
incorporações, tokens e conexões abertas. Por 7 dias um dono pode **Manter** (Configurações de outro workspace, ou
"Criar workspace" para quem não tem outro). Depois a tarefa diária apaga tudo em cascata. Durante o prazo não dá para
exportar: exporte antes, ou mantenha, exporte e peça de novo.

## Excluir a conta

A pessoa pede no **Perfil** (ou em "Criar workspace", se não tem nenhum), digitando o e-mail. Não há prazo para voltar.
Saem a conta, o perfil, o avatar, a biblioteca, as chaves, os tokens, as menções, os aceites dos termos e os convites para aquele e-mail. Os
desenhos ficam com o workspace; nos comentários e nas versões o nome vira "Pessoa removida". Um workspace em que ela
estava sozinha entra em exclusão. Quem é a única pessoa dona de um workspace com outras pessoas é recusada até passar
a posse ou excluir o workspace.

O que outras pessoas escreveram sobre ela (o nome no texto de um comentário ou de um desenho) é conteúdo delas e fica.
Excluir a conta não tira o e-mail da lista de acesso da instalação.

## Levar os dados

**Workspace** (só um dono, em Configurações): um `.zip` com

- `desenhos/` e `lixeira/`: um `.draw` por desenho, com as imagens dentro; abre em **Importar**;
- `modelos/`: um `.draw` por modelo do time, com as imagens dentro; o nome, a etapa, a frase e o código de cada um estão no `manifesto.json`;
- `documentos/`: Markdown, sem as figuras. O que não pôde ser convertido vai em `.yjs.json`, os registros originais;
- `comentarios/`, `membros.json` e `manifesto.json` (título, coleção, dono, datas e arquivo de cada desenho);
- `imagens/`: as imagens guardadas que não estão no `.draw`: as que o desenho não usa mais, e as que fariam o arquivo
  passar dos 64 MiB que a importação lê. No manifesto, `"problem": "images"` marca o desenho a que falta alguma: ele
  abre, sem ela.

Não vão: histórico de versões, ícones e estilos do time, links, incorporações, tokens, convites e chaves de IA. Um
desenho com mais de 50.000 elementos, ou grande demais para a importação, vai no arquivo e sai marcado com
`"importable": false`.

**Pessoa** (no Perfil): um JSON com o perfil, o avatar, os workspaces, as preferências, a biblioteca, os aceites dos termos, se houver, e os
comentários que ela escreveu. De um workspace em que ela não está mais, o comentário vai sem o nome do workspace nem o título do desenho.

Os limites estão em [Limites por pedido e por conexão](limites.md).

## Backups

O backup do banco, com a frequência, o prazo e quem o apaga, é do repositório `oute-infra-ops`. O que sai do app
continua nos backups já feitos até eles vencerem. Restaurar um backup traz de volta o que tinha sido excluído: depois
de uma restauração, as exclusões pedidas desde a data dele precisam ser refeitas.

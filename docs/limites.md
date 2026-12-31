# Limites por pedido e por conexão

O que o app aceita de um pedido e de uma conexão ao vivo (#289). As cotas de armazenamento são outro assunto (#282).
Os números estão em `internal/server/limits.go` e `internal/hub/hub.go`; os testes são `internal/server/limits_test.go`
e `internal/hub/hub_test.go`.

## De quem é o pedido: `DRAW_TRUSTED_PROXIES`

Os limites por endereço contam o endereço que `clientIP` devolve. A regra:

- `DRAW_TRUSTED_PROXIES` diz quantos proxies na frente do app **acrescentam** ao `X-Forwarded-For` o endereço de
  quem os chamou. O app lê a entrada de número *n* contando da direita: a que o proxy mais de fora escreveu. O que
  está à esquerda dela veio do visitante e é ignorado. `X-Real-IP` não é lido.
- `0`: vale o endereço da conexão (modo `dev`).
- Sem a variável, em modo `proxy`, vale `1`: o app só acredita no proxy imediatamente à frente. Em produção esse
  proxy é o oauth2-proxy, e o que ele escreve é o endereço do nginx do host. **Todos os visitantes contam como um só**
  até a variável ser definida; o app avisa isso no log ao subir.
- Em produção o caminho é nginx do host, depois oauth2-proxy, depois app: o valor é `2`, e está no
  `deploy/compose.yaml`. Conferido em 23/12/2026: o nginx acrescenta o endereço do visitante
  (`$proxy_add_x_forwarded_for`, papel `vhosts` do `oute-infra-ops`, lido no código) e o oauth2-proxy v7.15.4
  acrescenta o do nginx (medido com o binário, em HTTP e em WebSocket). O que o visitante manda fica à esquerda e
  é ignorado. Se um proxy entrar ou sair da frente do app, o número muda junto.
- Cabeçalho com menos entradas que o número configurado, ou com uma entrada que não é endereço: vale o endereço
  da conexão.
- IPv6 conta por `/64`.

## Rotas sem login (`/api/public/s/…`)

| O quê | Limite | Acima dele |
|---|---|---|
| Pedidos por endereço | 1.200 por minuto, rajada de 400 | 429, antes de qualquer consulta |
| Pedidos por link | 2.400 por minuto, rajada de 800 | 429, antes de ler o corpo |
| Token que não existe | — | 404 antes de ler o corpo; a conexão é fechada |
| Corpo do `unlock` | 4 KiB, 15 s para chegar | 413 |
| Corpo de comentário | 96 KiB, 15 s para chegar | 413 |
| Corpo de `content` por link | 16 MiB | 413 |
| Corpo de `content` de membro | 40 MiB (como antes) | 413 |
| Arquivo | 20 MiB (como antes) | 413 |
| Documento | 16 MiB (como antes) | 413 |
| Corpos de link acima de 256 KiB lidos ao mesmo tempo | 4; espera de até 5 s | 503 |
| Resposta | 2 min para o leitor levar | a conexão é cortada |
| Relatório da política de conteúdo (`POST /api/public/csp-report`) | 8 KiB; 30 por minuto por endereço, rajada de 60; 600 por minuto somando todos | 413 ou 429 |
| Imagem de incorporação | 120 por minuto por token (como antes), somando a parada e a animada | 429 |
| Setas na imagem animada (`?animated=1`) | 1.000 setas, 10 mil pontos de seta e 60 ms de pintura estimada por quadro ([peso](formatos.md#fluxo-animado)) | a imagem sai parada |
| Documentos de OAuth (`/.well-known/oauth-…`) | os 1.200 por minuto por endereço das rotas sem login | 429 |
| Registro de cliente OAuth (`POST /api/public/oauth/register`) | 32 KiB, 15 s para chegar; 30 por hora por endereço, rajada de 10 (em IPv6, também 90 por hora por /48, rajada de 30); 5.000 clientes ao todo, e com a lista cheia o mais antigo que ninguém autorizou e tem mais de 15 minutos dá o lugar ao novo; até 10 endereços de retorno de 2.000 caracteres | 413, 429 ou 503 |
| Troca e revogação de token OAuth (`POST /api/public/oauth/token` e `/revoke`) | 32 KiB, 15 s para chegar; os 1.200 por minuto por endereço | 413 ou 429 |
| Resposta da pessoa na tela de autorização (`POST /api/oauth/consent`, com login) | 20 por minuto por pessoa, rajada de 10 | 429 |

## Rotas com login que custam caro

| O quê | Limite | Acima dele |
|---|---|---|
| Criar workspace, por conta | 1 por minuto, rajada de 3 | 429 |
| Criar workspace, por endereço, somando as contas | 20 por hora, rajada de 20 | 429 |
| Criar convite, por workspace | 1 por minuto, rajada de 20 | 429 |
| Ver ou aceitar um convite, por conta | 6 por minuto, rajada de 12 | 429 |
| Pedir algo à IA (gerar, ler imagem, editar, conversar, revisar), por pessoa | 20 por minuto, rajada de 10 | 429 |
| Uma fala da conversa com o Draw | 2.000 caracteres; corpo de 256 KiB; 64 KiB de contexto (código, ids, seleção e últimas falas) | 400 (fala) ou 413 |
| API de agentes (`/api/v1/`, `/mcp`), por pessoa | 120 por minuto, rajada de 40 | 429 |
| API de agentes, por workspace, somando as pessoas | 600 por minuto, rajada de 200 | 429 |
| Enviar ícone SVG, por pessoa | 30 por minuto, rajada de 120 | 429 |
| Imagem PNG de um desenho (`?format=png`, `export_image`) | 15 s e 320 MiB por imagem, num processo à parte; uma de cada vez, espera de até 5 s; 4 milhões de pixels; 16 MiB de arquivo (2 MiB pelo MCP) | 422 (pesado demais) ou 503 |
| Elementos de um ícone, contadas as referências internas | 20.000 | 400, antes de pintar |
| Modelos do time, por workspace | 50; cada um com os elementos de um desenho (50.000, corpo de 40 MiB), até 20 MiB de imagens, nome de 80 e frase de 200 caracteres, código de 80.000 bytes | 422 (lista cheia), 413 (grande demais), 400 (texto) |

As outras rotas JSON (de membro) passam de 40 MiB para 1 MiB, menos as que levam um desenho inteiro
(`POST /api/scenes`, `PUT …/content`, `PUT /api/library`), que continuam em 40 MiB.

Os tetos por endereço e por link são folgados de propósito: vinte pessoas atrás do mesmo endereço, no mesmo link,
salvam uma vez a cada 1,2 s cada uma (1.000 pedidos por minuto), e um desenho com cem imagens faz cem pedidos ao abrir.
Quem recebe 429 ao salvar ou ao baixar uma imagem tenta de novo sozinho.

**Tamanho de um desenho:** nos dois desenhos de referência (`web/test/fixtures/arquitetura.dsl`, 37 elementos, e
`pedido.dsl`, 25), um elemento ocupa em média 660 e 693 bytes de JSON (maior: 1.265). A 680 bytes, 16 MiB são cerca de
24.000 elementos num único `content` (19.000 com a miniatura de até 2 MiB junto) e 4 MiB são cerca de 6.000 numa
única mensagem ao vivo. O editor manda só os elementos que mudaram desde o último envio.

**O que o editor manda, medido no navegador** (23/12/2026, `scripts/browser-check/tamanho-do-envio.mjs`, Chromium e WebKit,
elementos de cerca de 500 bytes):

| O que a pessoa faz | Maior mensagem ao vivo | Mais que saiu em 1 s | Salvar |
|---|---|---|---|
| Arrastar 40 elementos por 10 s | 20 KiB | 0,31 MiB | 20 KiB |
| Arrastar 500 elementos por 10 s | 253 KiB | 0,74 MiB (antes: 2,96, e a conexão caía) | 253 KiB |
| Arrastar 3.000 elementos por 10 s | 1,5 MiB | 1,5 MiB (antes: 4,45, e a conexão caía) | 1,5 MiB |
| Mover 10.000 elementos de uma vez | 3 MiB, em duas partes (antes: 4,7 MiB, e a conexão caía em laço) | 3 MiB | 4,7 MiB |
| Traço à mão livre de 40 s sem soltar | 39 KiB | 0,51 MiB | 104 KiB, com a miniatura |
| Inserir imagem | 1 KiB | — | imagem de 3,3 MiB; o canvas recusa a que passa de 4 MiB depois de reduzida a 1.440 px, com aviso |

O editor espaça as mensagens pelo tamanho (`web/src/editor/relay.ts`): no máximo 3 MiB numa mensagem e 768 KiB por segundo na
média, abaixo dos tetos da conexão. Quem assiste a um arrasto de milhares de elementos vê os passos mais espaçados, e a
posição final chega inteira. Um elemento sozinho acima de 3 MiB não vai ao vivo; só é salvo.

## Exportação (rotas com login)

`GET /api/w/{workspace}/workspace/export` (só `owner`) e `GET /api/account/export` (a própria pessoa).

| O quê | Limite | Acima dele |
|---|---|---|
| Exportações por workspace, e por pessoa | 6 por hora, rajada de 3 | 429 |
| Ao mesmo tempo, do mesmo workspace ou da mesma pessoa | 1 | 409 |
| Ao mesmo tempo, no servidor | 2 | 503 |
| Leitor que não leva nada | 1 min | a conexão é cortada |
| A exportação inteira | 2 h | a conexão é cortada |
| Documentos convertidos em Markdown | 1 MiB e 20 s cada um, 2 min no total | o documento vai como está guardado |

`?check=1` responde 204 ou a recusa, sem gastar nada. A resposta cortada chega ao navegador como download que falhou,
nunca como um arquivo que parece inteiro. O `ReadTimeout` do servidor não vale para a exportação: ele cancelaria a que
passasse de 5 min. As contagens ficam na memória do processo.

Medido em 23/12/2026 com o maior workspace que as cotas do plano `free` contam (200 desenhos, 500 MB de imagens, um
desenho de 50.000 elementos e um documento de 16 MB): 567 MB em 5 s na máquina de desenvolvimento, com pico de 133 MB a
mais de memória (`TestExportCeiling`). As cotas não contam elementos nem documentos: a memória acompanha o maior
desenho, e o tempo, a soma deles.

## Documento lido e gravado por agente

`get_document`, `update_document`, `edit_document` e `GET` e `PUT /api/v1/scenes/{id}/document` e
`POST …/document/edits`, além dos limites da API de agentes.

| O quê | Limite | Acima dele |
|---|---|---|
| Documento guardado | 1 MiB | 413 |
| Markdown lido | 4 MiB; a conversão para ao passar disso. Na ferramenta do MCP, 512 KiB (a REST entrega até 4 MiB) | 413 |
| Markdown gravado | 100.000 bytes; 20 níveis de lista e citação; 12.000 partes ([o que conta](documento.md#markdown-no-documento)); o resultado, 1 MiB | 413 (tamanho) ou 422 |
| Registros de um documento gravado por agente | 100, ou 768 KiB somados: a gravação que chega aí deixa um registro só, equivalente. Com registro estragado, não junta | 413 ao passar de 1 MiB |
| Uma conversão | 20 s e 672 MiB de memória (as do interpretador) | 422 |
| Trocas numa chamada de `edit_document` | 100; o texto que resulta, 100.000 bytes e o que a gravação aceita | 400 ou 413 |
| O que nenhuma troca de `edit_document` toca | Fica como está gravado: bloco, item, linha e célula; no bloco do trecho, só o que cada troca mudou é mudado; o que nenhum `old` cita não sai nem é escrito de novo. Quando não dá para garantir (a troca parte, junta ou muda o tipo de um bloco, ou muda a formatação, sem citar o texto que sai ou muda, a troca parte ou junta um texto com uma quebra de linha, o parágrafo ou código é grande demais para comparar, o trecho está num bloco que a leitura junta ou reparte, numa lista, citação ou tabela com parte que não se lê de volta uma a uma, num documento com leitura acima de 200.000 caracteres ou que não se converte de volta, ou entre blocos ou itens iguais demais), a troca é recusada e nada é gravado. Se o texto que resulta passa de 100.000 bytes, vale o 413 da linha acima | 422 |
| Uma chamada de `edit_document` | 1 conversão por tentativa (ler, trocar, gravar e ler o resultado, com o documento aberto uma vez), com 20 s (senão, 422); a espera pela vez, até 30 s por tentativa, com a pausa para a exportação dentro (senão, 503); até 3 tentativas quando alguém grava no meio | 409 |
| Uma chamada que converte um documento: leitura, gravação ou troca | 100 s ao todo, somando fila, pausas, conversões e tentativas; o proxy espera 120 s pelo app. Sem tempo para mais uma conversão, a chamada para e nada é gravado | 503, ou 409 se alguém gravou |
| Markdown que sozinho faz um documento grande, num token sem `read` | 768 KiB de documento, contando 32 bytes por bloco do texto e por item de lista | 413 |
| Documento gravado que não deixa lugar para esse Markdown, ou pesado demais para juntar, num token sem `read` | 255 KiB com tudo apagado; com registro estragado, 255 KiB de registros mais a mudança que apaga tudo; 100.000 pedaços (cada trecho escrito de uma vez é um) | 413 |
| Conversões de agente ao mesmo tempo, no servidor, somando leituras, gravações e trocas | 1 | as outras esperam a vez |
| Lugares na fila, por workspace | 1: os outros pedidos do workspace esperam atrás dele, sem passar na frente dos demais | |
| Espera pela vez | 30 s, com a pausa para a exportação dentro | 503 |
| Exportação de workspace convertendo | a conversão de agente espera até 10 s antes de começar, dentro dos 30 s da vez; a que já começou é interrompida uma vez e refeita, se a chamada ainda tem os 20 s de uma conversão | 503 sem esse tempo |

A exportação que encontra o conversor ocupado tenta de novo, dentro dos 2 min dela.

## Senha de link

- Senha nova tem ao menos 8 caracteres. Link criado antes continua abrindo com a senha que tem.
- Por endereço: 5 tentativas livres; depois cada tentativa faz o endereço esperar o dobro da anterior (2 s, 4 s, 8 s…),
  até 15 min. Por link: 20 tentativas livres; depois 1 s, 2 s, 4 s… até 1 min. Quem está esperando recebe 429 com
  `Retry-After`, e a senha não é conferida. A senha certa zera as duas contagens. Sem tentativa por 30 min, a
  contagem é esquecida.
- O teto por link é curto de propósito: quem erra de muitos endereços atrasa quem sabe a senha em no máximo 1 min por
  tentativa, e quem já abriu o link continua lendo.
- No máximo 2 senhas são conferidas ao mesmo tempo; a terceira espera até 2 s e recebe 503.
- A espera fixa de 400 ms por senha errada saiu: ela segurava uma conexão por pedido.
- As contagens ficam na memória do processo: reiniciar o app zera.
- A prova de que a senha foi dada vale 12 horas. Depois, os pedidos recebem 401, a conexão ao vivo aberta com ela é
  fechada, e a página pede a senha por cima do desenho, sem perder o que está na tela.

## Conexão ao vivo (WebSocket)

| O quê | Limite | Acima dele |
|---|---|---|
| Mensagem `update` e `doc` | 4 MiB | a conexão é fechada (1009) |
| `rtc`, `doc-sync`, `doc-cursor` | 64 KiB | idem |
| `pointer` | 16 KiB (o editor manda no máximo 100 ids selecionados) | idem |
| `call` e tipo desconhecido | 4 KiB | idem |
| Qualquer mensagem de quem só lê | 64 KiB | idem |
| Mensagens por conexão | 200 por segundo, rajada de 400 | a conexão é fechada (1008) |
| Bytes por conexão | 1 MiB por segundo, rajada de 8 MiB | idem |
| Fila de saída de uma conexão | 256 mensagens ou 16 MiB | a conexão lenta é fechada |
| Conexões por desenho | 100 | 429 |
| Conexões de convidado por link | 50 | 429 |
| Conexões de convidado por endereço | 50 | 429 |
| Conexões de um membro | 20 | 429 |

O editor que tem a conexão fechada conecta de novo e recarrega o desenho; nada do que foi salvo se perde. O hub tem
uma trava por desenho: um desenho cheio não segura os outros.

## Servidor HTTP

- `ReadHeaderTimeout` 10 s, `ReadTimeout` 5 min (o pedido inteiro, com o corpo: um envio de 20 MB a 1 Mbit/s leva
  160 s), `IdleTimeout` 2 min.
- Sem `WriteTimeout` geral: cortaria a conexão ao vivo e a espera pela IA ([esperas](esperas-na-requisicao.md)). As
  rotas sem login têm o prazo próprio de 2 min para a resposta; a conexão ao vivo sai dos prazos do servidor quando é
  assumida pelo WebSocket.

## Linguagem de diagramas no servidor

A API de agentes, a IA e a exportação do documento em Markdown rodam o código da linguagem (TypeScript) num interpretador
que fica num processo filho do próprio binário (`internal/dsl/child.go`), sem o ambiente do servidor.

| O quê | Limite | Acima dele |
|---|---|---|
| Memória do processo | 672 MiB (a partir de 480, a limpeza de memória trabalha mais) | o processo morre e o pedido é recusado (422: "make it smaller") |
| Tempo de uma chamada, com o script já carregado | 20 s | idem |
| Markdown que vira documento (`ApplyMarkdown`, ainda sem rota) | 100.000 bytes, 20 níveis de lista e citação, 12.000 partes; resultado de até 1 MiB ([o que conta](documento.md#markdown-no-documento)) | recusado inteiro, com o motivo |
| Diagramas ao mesmo tempo | 2 (e 2 documentos, divididos entre a exportação e a leitura por agente); espera de até 5 s | 503 |
| Chamadas por processo | 200, ou uma de 2 s ou mais, ou 2 min parado | o próximo pedido sobe outro |

O maior diagrama da linguagem (300 nós, 600 conexões com nome) segura 467 MiB, 596 na conta do kernel, no mesmo tempo que
sem teto. O teto fica bem acima porque o lixo à espera de limpeza varia com a máquina: com 512 MiB, a do CI recusou esse
diagrama. O LXC tem 512 MiB ao todo, então o limite dele chega antes num diagrama desse tamanho: os filhos se oferecem ao kernel
como os primeiros a sair (`oom_score_adj`), e quem morre é o filho, não o servidor. Ensaiado, com o teto anterior, com o app num container de
512 MiB e dois desses diagramas ao mesmo tempo: um recusado por memória, o outro pelo prazo, e o app seguiu de pé.

Medido em 23/12/2026, máquina de desenvolvimento, por chamada, antes (no processo do servidor) e depois: ler o código
3 a 7 ms e 3 a 6 ms; desenhar um diagrama de três formas 256 a 370 ms e 311 a 369 ms; código do desenho 4 a 17 ms e
5 a 9 ms. Subir o filho e carregar o script custa cerca de 0,45 a 0,6 s, na primeira chamada depois de 2 min parado; antes,
esse custo (0,5 s) vinha uma vez na vida do servidor. O diagrama de 300 nós e 600 conexões leva 16 a 17 s, como antes. O filho parado ocupa cerca de 85 MB, que antes ficavam no servidor
em parte (47 MB) e para sempre.

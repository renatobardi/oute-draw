# AGENTS.md

O oute-draw é um app colaborativo de diagramas, um backend Go com o editor `@excalidraw/excalidraw` (MIT) embutido. Roda no LXC `draw-prd` do `oute-server`, atrás do oauth2-proxy com login Google, e guarda o estado no `oute-supabase-db`.

## Antes de mexer

- **Código:** `make check` é o que o CI roda (gofmt, vet, `bash -n` dos scripts, tipos do web, testes). Os testes do servidor precisam de um Postgres real em `DRAW_TEST_DATABASE_URL` e apagam as tabelas do schema de teste.
- **O que existe** (LXC, vhost, certificado, tenant) está declarado no `oute-catalog`. **Como se aplica** (nginx, deploy por pull, monitor, DNS, backup) está no `oute-infra-ops`. Este repositório entrega a imagem, o `deploy/compose.yaml` e o `ops/provision_lxc.sh`. O passo a passo está em `docs/deploy.md`.

## Operação em produção

As regras valem para todos os repositórios do parque e estão em `oute-infra-ops/docs/agents/operations.md`. As que mais pesam aqui:

- **Uma ação numerada por vez.** O dono roda os comandos no Mac dele; o agente não alcança o host. Diga qual saída esperar e o que significa "pare".
- **Segredos** (`DRAW_SECRET`, senha do banco, `ANTHROPIC_API_KEY`) vêm do Vaultwarden e entram por `read -rs` + stdin. Nunca no chat, numa linha de comando ou num arquivo do repo. Um segredo que vazou é rotacionado.
- **Rodar o `ops/provision_lxc.sh` de novo é uma mudança em produção:** avise antes. Ele só toca o host por `lxc info/list/config/start`; todo o resto roda dentro do LXC.
- **Edição manual no LXC vai para este repo no mesmo dia.** O firewall do LXC (`/etc/nftables.conf`, tabela `inet oute_draw`) é gerado pelo `ops/provision_lxc.sh`: mude o script, não o arquivo.

## Firewall do LXC

- O hook `forward` vê a porta **depois** do DNAT do Docker. Regra para um container cita a porta do container, não a publicada.
- Só o host (IP da bridge) e o Uptime Kuma alcançam as portas do app. O Kuma precisa do accept para o monitor de porta por LXC, gerado do catálogo; sem ele o monitor fica vermelho. Nunca abra para o Kuma uma porta sem login.
- Containers Docker do host também saem com o IP da bridge, mas a tabela `inet oute_isolation` do host os derruba antes. É ela que torna seguro liberar o host.

## App novo ou mudança de rota

Um merge no `oute-catalog` não provisiona nada. No `oute-infra-ops` é preciso aplicar `dns.yml` (inclui o `/etc/hosts` das LXCs), `vhosts.yml`, `backup.yml`, `monitoring.yml` e `draw-deploy.yml`, e depois conferir com `site.yml --check` dando `changed=0`. Em 2026-12-11 o vhost do draw estava fora do `/etc/hosts` e do plano de backup até isso ser feito.

## Design

- A referência visual e de comportamento das telas é `docs/design/draw-v1/` (prints, especificação e fonte do mockup). Issues do épico #8 seguem esse material; em dúvida, vale o `README.md` de lá.
- Nada na interface pode remeter ao motor de canvas usado por baixo (nome, cores, fontes, links). Abrir e salvar arquivos dele é permitido.

## Pendências

- #5: importar draw.io e melhorar o texto para diagrama (diagram-design).
- #6: configurar `ANTHROPIC_API_KEY` para ligar o texto para diagrama.

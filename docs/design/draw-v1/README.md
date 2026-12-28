# Draw — design v1

Referência visual e de comportamento para o épico #8 (issues #9 a #27). Aprovada pelo dono em 12/12/2026.

- `prints/` — cada tela e estado do mockup, claro e escuro. **Comece por aqui.**
- `mockup/` — fonte do mockup (`*.dc.html`). É HTML com estilos inline e um bloco de script de estado: leia para tirar valores exatos (cores, tamanhos, espaçamentos, textos), não para rodar nem copiar a estrutura. O canvas de design onde ele vive é privado; esta pasta é a cópia oficial.
- `tokens/` — tokens do DS do Kubo (`colors.css`, `typography.css`, `radius.css`), base da Fase 0.1 (#9). O que o Draw mudou e acrescentou no DS está em [`../ds-draw.md`](../ds-draw.md).

Quando o print e este texto divergirem, vale este texto. Quando o print e o `mockup/` divergirem em um valor, vale o `mockup/`.

## 1. Identidade

- **Marca:** sakura do Kubo + a palavra "Draw" (Inter 600, -0,025em). Nada de "suíte Oute" junto do logo. A sakura é o desenho exato do Kubo (`Sakura` em `web/src/ui/components.tsx`): 5 pétalas com entalhe giradas de 72°, estames e ponto central, cores por `--sakura-petal` e `--sakura-ink`.
- **Frase:** "Pense junto. Mostre pronto." (badge da home).
- **Sem associação com o motor.** O Draw concorre com o produto da lib que usa por baixo. Proibido na interface: o nome da lib, o roxo de seleção dela (`#6965db`), a paleta padrão dela, as fontes manuscritas do pacote, links para o site ou as bibliotecas públicas dela. Abrir e salvar arquivos dela é permitido, sempre como "arquivos de outros quadros" ou numa lista de formatos.
- **Vocabulário:** Slide (não frame), Papel (o fundo do canvas), Acabamento (limpo/esboço), Papel semântico (o tipo do elemento: Externo, Serviço…), Desenho, Coleção, Lixeira, Membros.
- **Nomes no código:** o fundo do canvas é `--canvas-background` (e `--canvas-dot`); os papéis semânticos são `--role-<papel>`, `--role-<papel>-soft` e `--role-<papel>-group` (`external`, `service`, `security`, `data`, `messaging`, `highlight`), em `web/src/ui/theme.css`. Nunca `--paper-*` para papéis.
- **Idioma:** textos visíveis em PT-BR; código, rotas e identificadores em inglês.

## 2. Interface (DS do Kubo)

A referência do Kubo é a pasta `docs/design/v3/` do repositório `renatobardi/kubo` (a `mvp/` de lá virou histórico). Cada diferença entre o Draw e ela, com o motivo e a situação, está em [`../ds-draw.md`](../ds-draw.md).

| Item | Regra |
| --- | --- |
| Fonte | Inter Variable self-hosted, 14 px como base; títulos de página 20 px/600; títulos de card e diálogo 16 px/500; meta 12 px; legendas mono 10 px em caixa-alta com 0,08em |
| Cor | Tokens de `tokens/colors.css`. Primária quase preta mono (inverte para quase branca no escuro). Cor só com significado |
| Botões | Pílula (`--radius-4xl`), 36 px (sm 32, xs 24), hover a 80%, afunda 1 px ao clicar, foco com anel de 3 px |
| Destrutivo | Sempre tingido: fundo `destructive` a 10%, texto `destructive` |
| Cards | Planos, `--radius-2xl`, anel de 1 px em `foreground` a 10%, sem sombra |
| Diálogos | `--radius-4xl`, fundo `popover`, véu preto a 35% |
| Ícones | Lucide, 16 px, traço 2 |
| Tema | Classe `.dark` no `<html>`, salva em `localStorage`; primeira visita segue o sistema |
| Telas novas | Raiz com a classe `.ui-theme` (traz o reset mínimo e a tipografia, em `@layer base`; os utilitários do Tailwind sempre vencem). Use os componentes de `web/src/ui/components.tsx`; não recrie botão, campo ou card |
| Busca | Ícone dentro do campo à esquerda, texto com recuo de 36 px (no mockup o campo de busca é um `<input>` próprio por causa disso) |

## 3. Papel do canvas

- Claro `oklch(0.985 0.003 80)`, escuro `oklch(0.18 0.005 50)`.
- Grade de pontos 1 px a cada 22 px, `foreground` a 10–14%, **só durante a edição**. Apresentação, link de leitura e export não mostram a grade.

## 4. Papéis semânticos do conteúdo

Cada elemento do diagrama tem um papel semântico. Cada papel tem três tons: traço/ícone (`--role-<papel>`), preenchimento suave (`--role-<papel>-soft`) e fundo de grupo (`--role-<papel>-group`, o traço a 7%).

| Papel | Traço claro | Suave claro | Traço escuro | Suave escuro |
| --- | --- | --- | --- | --- |
| Externo | `oklch(0.5 0.012 60)` | `oklch(0.95 0.005 60)` | `oklch(0.72 0.012 60)` | `oklch(0.3 0.008 60)` |
| Serviço | `oklch(0.52 0.13 250)` | `oklch(0.94 0.03 250)` | `oklch(0.74 0.11 250)` | `oklch(0.3 0.05 250)` |
| Segurança | `oklch(0.55 0.17 27)` | `oklch(0.95 0.03 27)` | `oklch(0.74 0.13 27)` | `oklch(0.31 0.06 27)` |
| Dados | `oklch(0.52 0.11 155)` | `oklch(0.94 0.035 155)` | `oklch(0.74 0.1 155)` | `oklch(0.3 0.05 155)` |
| Mensageria | `oklch(0.6 0.13 70)` | `oklch(0.95 0.04 80)` | `oklch(0.78 0.11 75)` | `oklch(0.32 0.05 75)` |
| Destaque (sakura) | `oklch(0.62 0.1 0)` | `#f4c9d4` | `#f4c9d4` | `oklch(0.34 0.05 0)` |
| Pessoa | `#7a4fb5` | `#eee6f8` | `#b99be0` | `#2e2340` |
| IA | `#09707a` | `#d9f0f2` | `#5cc1ca` | `#16313a` |

Presença (cursores e avatares de outras pessoas): `oklch(0.5 0.12 245)` e `oklch(0.52 0.15 0)`, texto branco. Laser: `oklch(0.62 0.2 27)` com halo.

## 5. Regras do diagrama

Referência completa em `prints/07-diagrama-referencia.png` e `mockup/Diagram.dc.html`.

- **Nó com ícone:** quadrado de 44 px, raio 11; ícone de 24 px, traço 1,8; nome embaixo (13 px/500) e legenda (11 px, `muted-foreground`). Caixa com borda só para conceitos sem ícone.
- **Grupo:** retângulo raio 14, fundo do papel a 7%, borda de 1 px no papel a 45%. Etiqueta em pílula mono 10 px, caixa-alta, 0,08em, na borda de cima (ou de baixo, se uma conexão entra pelo topo). Grupos podem aninhar (host → LXC).
- **Conectores:** 1,25 px em `foreground` a 55%, seta pequena preenchida, cantos de 6 px no cotovelo. Tracejado 6/6 = assíncrono. Rótulo em pílula 11 px sobre o papel, ao lado da linha, nunca em cima.
- **Nota:** fundo sakura suave, raio 4, texto 13 px.
- **Seleção:** contorno de 1,5 px na cor primária, alças quadradas de 9 px. Nunca o roxo da lib.

### Estilo do diagrama (vale para o quadro todo)

| Chave | Opções | Efeito |
| --- | --- | --- |
| Cor | **Pastel** · Forte · Contorno | Pastel: quadrado suave, ícone no traço. Forte: quadrado cheio no traço, ícone no papel; grupo a 14% com borda cheia de 1,5 px. Contorno: só traço; grupo sem fundo, borda tracejada |
| Acabamento | **Limpo** · Esboço | Esboço = traço à mão (no produto, rough.js, MIT); a nota ganha leve rotação |
| Tipo | **Inter** · Mono · Manuscrita | Manuscrita = fonte própria de licença OFL (o mockup usa Caveat só para ilustrar), +4 px |
| Conector | **Cotovelo** · Reto · Arco | Muda só o desenho das linhas, nunca as posições |
| Texto | **P** · M · G | Nome do nó 13 / 15 / 17 px |

Negrito = padrão. Trocar qualquer chave redesenha tudo sem mover nada.

## 6. Telas e estados

| Tela | Prints | Issue |
| --- | --- | --- |
| Home pública | `01-home`, `01-home-escuro` | #10 |
| Entrar | `02-login`, `02-login-escuro` | #10 |
| Workspace | `03-workspace-grade`, `-lista`, `-lixeira`, `-membros`, `-menu-desenho`, `-novo-desenho`, `-importar`, `-escuro` | #11 |
| Canvas novo | `04-canvas-novo-modelo`, `-ia`, `-codigo` | #11, #16, #20 |
| Editor | `05-editor-estilo-do-diagrama`, `-cor-forte`, `-esboco-manuscrita-arco`, `-propriedades-do-elemento`, `-comentarios`, `-historico`, `-slides`, `-codigo`, `-biblioteca`, `-menu`, `-exportar`, `-compartilhar`, `-ia`, `-ia-mermaid`, `-chamada`, `-apresentando`, `-escuro` | #12, #16–#20 |
| Link compartilhado | `06-link-com-senha`, `-senha-errada`, `-pode-ver`, `-pode-editar`, `-expirado`, `-revogado` | #14 |
| Diagrama de referência | `07-diagrama-referencia` | #18 |

### Comportamentos que o print não mostra

- **Home:** sem sessão, `/` é a home e `/login` o card; "Entrar com Google" vai para `/oauth2/start?rd=…`. Com sessão, `/` abre o workspace.
- **Workspace, diferente dos prints `03-workspace-*`** (decisão de 22/12/2026, issue #235): o item ativo da barra lateral usa `--sidebar-accent`, não o preto do botão primário; a barra usa `--sidebar` e `--sidebar-border`; "Novo desenho" fica só no cabeçalho da página, em todas as telas do workspace, e não na barra lateral. A 390 px a navegação continua sendo a gaveta.
- **Workspace:** a busca filtra por título e pelo texto dentro do desenho. Menu do desenho: abrir, renomear, duplicar, exportar, mover para coleção, mover para a lixeira. Na lixeira: restaurar e excluir de vez. Membros: só admin troca papel; a própria linha fica bloqueada. "Novo desenho" abre a janela de modelos.
- **Editor:**
  - Nada selecionado → painel **Estilo do diagrama**; elemento selecionado → painel **Propriedades** (papel, traço, fundo, preenchimento, espessura, estilo do traço, bordas, opacidade, camadas, ações).
  - Clicar no papel do canvas desmarca.
  - Um painel lateral por vez (comentários, histórico, slides, código, biblioteca), abre e fecha pelo mesmo botão.
  - Clicar num pino de comentário abre a conversa.
  - Código e desenho em sincronia; "Aplicar" com Ctrl+Enter.
  - Chamada: barra flutuante com microfone, tela e sair (tingido).
  - Apresentação: papel sem grade, laser, setas e contador, Esc sai.
- **Link compartilhado:** senha errada mostra o erro tingido e mantém o campo; leitura tem só zoom, apresentar, exportar e "Entrar no Draw"; edição por convidado tem a barra reduzida de ferramentas e presença.

## 7. Fora deste mockup

- O conteúdo do canvas é ilustrativo: no produto quem desenha é o motor por trás de `CanvasEngine` (#12), com o modelo `.draw` (#13).
- A barra cinza "Estado do link (controle do mockup)" do print do link não existe no produto.
- Os números (contagens, datas, pessoas) são de exemplo.

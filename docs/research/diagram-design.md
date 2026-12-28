# Estudo: diagram-design

[cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) (MIT) é
uma *skill* para agentes de IA (Claude Code, Codex, Cursor…) que desenha diagramas
"editoriais" como **um arquivo HTML com SVG inline**, no estilo visual da sua marca.
Cópia fixada em `third_party/diagram-design/` (commit `8007a1d`).

> Estudo feito antes da linguagem de diagramas, da importação de draw.io e PlantUML e do servidor MCP, que já existem;
> fica como registro.

## O que ele é, e o que não é

Não é um editor, nem uma biblioteca de renderização: não há motor de layout. É um
conjunto de **instruções muito detalhadas** (como escolher o tipo de diagrama, regras
de conector, orçamento de complexidade, tokens de cor) que um modelo de linguagem segue
para escrever o SVG à mão, mais **scripts Python determinísticos** em volta:

| Peça | O que faz |
|---|---|
| `SKILL.md` + `references/type-*.md` | 52 tipos de diagrama (arquitetura, sequência, ER, swimlane, Wardley, Sankey, Gantt…), cada um com gramática de layout e anti-padrões |
| `references/style-guide.md`, `onboarding.md`, `profiles.md` | Tokens semânticos (`paper`, `ink`, `accent`…), contrato de contraste WCAG, "puxar a marca de um site" e perfis salvos por cliente |
| `scripts/*_extract.py` | Importadores de **draw.io, Mermaid, Excalidraw e PlantUML** para uma representação intermediária (IR): nós, arestas, containers, hubs, ciclos, tipo sugerido |
| `scripts/verify_geometry.py`, `self_check.py` | Linter de geometria: sobreposição, rótulo encostado na linha, conector passando atrás de caixa, pontos de encaixe compartilhados |
| `scripts/export_{svg,png,pdf}.py` | Exportação (PNG e PDF via Playwright) |
| `scripts/mcp_server.py` | Servidor MCP sem dependências: `check`, `render`, `export` sobre um HTML |

A filosofia é o oposto do Excalidraw: o oute-draw é **esboço à mão livre, editável e
colaborativo**; o diagram-design é **peça final, precisa e com marca**, gerada por IA e
não editável depois (é SVG). Por isso a pergunta útil não é "copiar o diagram-design",
e sim "o que dele preenche lacunas do oute-draw".

## O que vale trazer, por prioridade

### 1. Importar draw.io e PlantUML — alto valor, esforço médio

Hoje o oute-draw importa `.excalidraw` e converte Mermaid (via o diálogo de texto para
diagrama). Muita gente tem diagramas antigos em **draw.io**. O `drawio_extract.py` já
resolve a parte chata: decodifica XML cru, payload deflate+base64 e PNG/SVG com
`mxfile` embutido, e achata grupos em coordenadas absolutas.

**Como:** portar a extração para Go (no servidor) ou TypeScript (no navegador) e, em
vez do IR em Markdown, gerar elementos do Excalidraw com `convertToExcalidrawElements`,
**mantendo as posições do arquivo** (para nós a geometria interessa; o diagram-design a
descarta porque redesenha). PlantUML entra depois, pelo mesmo caminho.

### 2. "Versão de apresentação" de um desenho — alto valor, esforço médio

Um botão no editor: pega o desenho (ou a seleção), extrai o IR (o
`excalidraw_extract.py` faz exatamente isso) e pede à IA, já configurada no servidor
(`OPENROUTER_API_KEY`), um **SVG editorial redesenhado** seguindo `SKILL.md` e o
`type-*.md` escolhido. O resultado vira um arquivo para baixar ou uma imagem inserida
num frame. Resolve o caso "rascunhei na reunião, agora preciso disso num documento".

Cuidados: as instruções são longas (custo por chamada); o retorno é HTML/SVG gerado por
modelo e precisa ser **sanitizado** antes de exibir (é conteúdo não confiável); rodar o
`verify_geometry` portado sobre o resultado antes de entregar.

### 3. Melhorar o texto para diagrama — valor médio, esforço baixo

O prompt atual só pede Mermaid. Dá para incorporar duas ideias baratas do
diagram-design: **escolher o tipo pelo conteúdo** (a tabela "se você está mostrando…
use…") e o **orçamento de complexidade** (no máximo ~9 nós e 12 setas; acima disso,
dividir em visão geral + detalhe). Também dá para aceitar como entrada um arquivo
draw.io ou PlantUML colado.

### 4. Biblioteca de ícones e modelos — valor médio, esforço baixo a médio

- **Ícones:** o conjunto deles (Tabler MIT, Simple Icons CC0, log-z MIT; servidor, banco,
  K8s, Docker, Postgres, Nginx, AWS…) cabe como itens da biblioteca do oute-draw.
  Licenças permitem; manter a atribuição.
- **Modelos por tipo:** "Novo desenho a partir de modelo" com esqueletos de arquitetura,
  sequência, swimlane, Wardley, kanban, jornada etc., já com frames para virar slides.

### 5. Paletas da marca — valor médio, esforço médio

Os tokens semânticos (`paper`, `ink`, `accent`, `link`…) com contrato de contraste
mapeiam bem para uma **paleta do workspace**: cores-padrão de traço e preenchimento no
editor, aplicadas a todos. O fluxo "extrair a marca de um site" pode vir depois, via IA.

### 6. Servidor MCP do oute-draw — valor alto para uso com agentes, esforço médio

Inspirado no `mcp_server.py`, mas sobre os **nossos** dados: um MCP que lista, lê e cria
desenhos no oute-draw. Assim o Claude Code (ou o Backstage) poderia "desenhar a
arquitetura deste repo no oute-draw" e o resultado continuaria editável e colaborativo.
Exige autenticação por token própria, fora do oauth2-proxy (como o listener de
automação do Backstage).

## O que não vale trazer

- **O renderizador em si** (HTML/SVG desenhado pelo modelo): não é editável, conflita
  com o modelo de dados do Excalidraw e com a colaboração.
- **Animações e os 52 tipos como formatos próprios**: no oute-draw tudo é elemento do
  Excalidraw; os tipos entram como *modelos*, não como novos tipos de elemento.
  **Revisto** pela [decisão do Bardi na #385](https://github.com/renatobardi/oute-draw/issues/385#issuecomment-8092961053): o
  [fluxo animado](../formatos.md#fluxo-animado) entrou, derivado das setas e sem virar elemento do desenho.
- **Google Fonts**: o diagram-design carrega fontes do Google; o oute-draw serve fontes
  localmente e deve continuar assim.

## Próximo passo sugerido

Começar pelo item 1 (importar draw.io) e pelo item 3 (prompt do texto para diagrama):
ambos se apoiam no que já existe, não dependem de decisões de produto e dão retorno
imediato. Os itens 2 e 6 merecem uma conversa antes, porque mudam custo de IA e
superfície de segurança.

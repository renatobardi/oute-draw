// O que a página Integrações sabe: os clientes, os passos de cada forma de conectar e como ler o teste de
// conexão. Os passos e o que foi conferido vêm de docs/agentes.md; um teste mantém os dois em passo.
import type { ApiCall } from "./api";

/** As formas de conectar: autorizar numa tela, colar um token no cliente MCP, ou usar a API REST. */
export type Way = "oauth" | "token" | "rest";

export const WAYS: { id: Way; label: string; when: string }[] = [
  { id: "oauth", label: "Autorizar pelo navegador", when: "Para o cliente que aceita OAuth. Você só autoriza numa tela; não há token para guardar." },
  { id: "token", label: "Token no MCP", when: "Para o cliente em que dá para configurar um token, e para terminal sem navegador ou CI." },
  { id: "rest", label: "Token na API REST", when: "Para agente sem MCP, script e automação. Ele aprende a API num texto só." },
];

export type Step = { text: string; code?: string; /** O passo em que a pessoa cria o token, nesta tela. */ newToken?: true };

export type Client = {
  id: string;
  name: string;
  /** Conferido por nós, conectando de verdade, nestas formas. As outras vêm da documentação do cliente. */
  checked: Way[];
  steps: Partial<Record<Way, (origin: string) => Step[]>>;
};

const TOKEN: Step = { text: "Crie um token e copie-o: ele aparece uma vez só.", newToken: true };
const EXPORT: Step = { text: "No terminal em que o cliente roda, guarde o token numa variável de ambiente, no lugar das reticências.", code: "export DRAW_TOKEN='draw_…'" };
const json = (v: unknown) => JSON.stringify(v, null, 2);

export const CLIENTS: Client[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    checked: ["oauth", "token"],
    steps: {
      oauth: (o) => [
        { text: "Adicione o Draw.", code: `claude mcp add --transport http draw ${o}/mcp` },
        { text: "Entre. O navegador abre a tela do Draw: escolha o workspace e o que o agente pode fazer.", code: "claude mcp login draw" },
      ],
      token: (o) => [
        TOKEN,
        EXPORT,
        { text: "Na raiz do projeto, crie o arquivo .mcp.json. Ele guarda o nome da variável, não o token.", code: json({ mcpServers: { draw: { type: "http", url: `${o}/mcp`, headers: { Authorization: "Bearer ${DRAW_TOKEN}" } } } }) },
      ],
    },
  },
  {
    id: "codex",
    name: "Codex",
    checked: ["oauth"],
    steps: {
      oauth: (o) => [{ text: "Adicione o Draw. O navegador abre a tela do Draw: escolha o workspace e o que o agente pode fazer.", code: `codex mcp add draw --url ${o}/mcp` }],
      token: (o) => [TOKEN, EXPORT, { text: "Adicione o Draw, dizendo o nome da variável.", code: `codex mcp add draw --url ${o}/mcp --bearer-token-env-var DRAW_TOKEN` }],
    },
  },
  {
    id: "pi",
    name: "Pi",
    checked: ["oauth", "token"],
    steps: {
      oauth: (o) => [
        { text: "Adicione o Draw.", code: `pi mcp add draw --url ${o}/mcp` },
        { text: "Entre. O navegador abre a tela do Draw: escolha o workspace e o que o agente pode fazer.", code: "pi mcp login draw" },
      ],
      token: (o) => [TOKEN, EXPORT, { text: "Adicione o Draw, dizendo o nome da variável.", code: `pi mcp add draw --url ${o}/mcp --bearer-token-env-var DRAW_TOKEN` }],
    },
  },
  {
    id: "claude",
    name: "Claude (app e web)",
    checked: [],
    steps: {
      oauth: (o) => [
        { text: "Em claude.ai, abra Customize, Connectors. Escolha Add e depois Add custom connector." },
        { text: "Cole o endereço e continue.", code: `${o}/mcp` },
        { text: "Em Sign-in method, escolha OAuth com Automatic registration. Depois Add e Connect." },
        { text: "Na tela do Draw, escolha o workspace e o que o agente pode fazer." },
      ],
    },
  },
  {
    id: "antigravity",
    name: "Antigravity",
    checked: [],
    steps: {
      oauth: (o) => [
        { text: "No arquivo ~/.gemini/config/mcp_config.json, ponha o Draw.", code: json({ mcpServers: { draw: { serverUrl: `${o}/mcp` } } }) },
        { text: "Abra a lista de servidores MCP do Antigravity, escolha draw e depois Authenticate." },
        { text: "Na tela do Draw, escolha o workspace e o que o agente pode fazer. Se ele mostrar um código, cole-o de volta no Antigravity." },
      ],
      token: (o) => [
        TOKEN,
        {
          text: "No arquivo ~/.gemini/config/mcp_config.json, ponha o Draw, com o token no lugar das reticências. O token fica escrito nesse arquivo: não o ponha num repositório.",
          code: json({ mcpServers: { draw: { serverUrl: `${o}/mcp`, headers: { Authorization: "Bearer draw_…" } } } }),
        },
      ],
    },
  },
  {
    id: "manus",
    name: "Manus",
    checked: [],
    steps: {
      token: (o) => [
        TOKEN,
        { text: "No Manus, abra Connectors, Create, Add MCP by URL e cole o endereço.", code: `${o}/mcp` },
        { text: "No campo de autenticação, escolha Bearer token e cole o token." },
      ],
    },
  },
  {
    id: "cursor",
    name: "Cursor (Grok Build)",
    checked: [],
    steps: {
      oauth: (o) => [
        { text: "No arquivo ~/.cursor/mcp.json, ponha o Draw.", code: json({ mcpServers: { draw: { url: `${o}/mcp` } } }) },
        { text: "Siga o pedido de autorização que ele mostra. Na tela do Draw, escolha o workspace e o que o agente pode fazer." },
      ],
      token: (o) => [TOKEN, EXPORT, { text: "No arquivo ~/.cursor/mcp.json, ponha o Draw.", code: json({ mcpServers: { draw: { url: `${o}/mcp`, headers: { Authorization: "Bearer ${env:DRAW_TOKEN}" } } } }) }],
    },
  },
  {
    id: "devin-cli",
    name: "Devin (CLI)",
    checked: ["token"],
    steps: {
      token: (o) => [
        TOKEN,
        EXPORT,
        {
          text: "Na raiz do projeto, no arquivo .devin/mcp_config.json, ponha o Draw. Ele guarda o nome da variável, não o token. Para todos os seus projetos, o arquivo é ~/.config/devin/mcp_config.json. O lugar do arquivo vem da documentação do Devin; só o conteúdo foi conferido.",
          code: json({ mcpServers: { draw: { url: `${o}/mcp`, headers: { Authorization: "Bearer ${env:DRAW_TOKEN}" } } } }),
        },
      ],
    },
  },
  {
    id: "devin-desktop",
    name: "Devin Desktop",
    checked: [],
    steps: {
      token: (o) => [
        TOKEN,
        {
          text: "O Devin Desktop é um app de janela, e a documentação não diz de onde ele lê a variável. Guarde o token numa variável de ambiente que o app veja ao abrir (por exemplo, abra o app a partir deste terminal), no lugar das reticências.",
          code: "export DRAW_TOKEN='draw_…'",
        },
        {
          text: "Na raiz do projeto, no arquivo .devin/mcp_config.json, ponha o Draw. Ele guarda o nome da variável, não o token. Para todos os seus projetos, o arquivo é ~/.config/devin/mcp_config.json. O lugar do arquivo vem da documentação do Devin; ainda ninguém conectou por aqui.",
          code: json({ mcpServers: { draw: { url: `${o}/mcp`, headers: { Authorization: "Bearer ${env:DRAW_TOKEN}" } } } }),
        },
      ],
    },
  },
  {
    id: "rest",
    name: "Agente sem MCP",
    checked: ["rest"],
    steps: {
      rest: (o) => [
        TOKEN,
        { ...EXPORT, text: "Guarde o token numa variável de ambiente do agente, no lugar das reticências." },
        { text: "Diga ao agente, completando o pedido:", code: `Leia ${o}/llms.txt e use a API do Draw para … O token está na variável de ambiente DRAW_TOKEN.` },
      ],
    },
  },
];

export const waysOf = (c: Client): Way[] => WAYS.map((w) => w.id).filter((w) => c.steps[w]);

/** O pedido que a pessoa cola no agente para testar. */
export const TEST_PROMPT = "Liste os meus desenhos no Draw.";

// ---------------------------------------------------------------- o teste de conexão

/** Como uma chamada foi respondida: `refused` é a credencial que não serviu; `failed`, um pedido que não deu certo com ela valendo. */
export type Outcome = "accepted" | "refused" | "failed";

export const outcomeOf = (status: number): Outcome => (status === 401 || status === 403 ? "refused" : status >= 400 ? "failed" : "accepted");

// Um cliente MCP pergunta se há canal de eventos; não há, e o 405 é a resposta certa: não diz nada da conexão.
const noise = (c: ApiCall) => c.route === "/mcp" && c.status === 405;

const keyOf = (c: ApiCall) => [c.at, c.tokenId, c.method, c.route, c.tool, c.status].join("|");

/** As chamadas que já existiam quando o teste começou. Pelo registro, e não pelo relógio, que pode diferir do servidor. */
export const baseline = (calls: ApiCall[]): Set<string> => new Set(calls.map(keyOf));

export type Verdict = { state: "waiting" } | { state: "connected" | "refused"; call: ApiCall };

/**
 * O que o teste já sabe. `mine` diz se a chamada é da conexão que está sendo testada. Basta uma em que a credencial valeu:
 * um pedido que falhou por outro motivo também prova que o agente chegou aqui.
 */
export const verdict = (calls: ApiCall[], before: Set<string>, mine: (c: ApiCall) => boolean): Verdict => {
  const fresh = calls.filter((c) => !noise(c) && !before.has(keyOf(c)) && mine(c)); // da mais nova para a mais velha
  const worked = fresh.filter((c) => outcomeOf(c.status) !== "refused");
  const call = worked.find((c) => c.tool) ?? worked[0];
  if (call) return { state: "connected", call };
  return fresh.length ? { state: "refused", call: fresh[0] } : { state: "waiting" };
};

/** O que foi chamado, para a tela. */
export const callText = (c: Pick<ApiCall, "method" | "route" | "tool">): string =>
  c.tool ? `ferramenta ${c.tool}` : c.route === "/mcp" ? "primeiro contato pelo MCP" : c.route === "(none)" ? "endereço que não existe na API" : `${c.method} ${c.route}`;

export const refusalText = (status: number): string =>
  status === 401
    ? "O token está vencido ou foi revogado, ou a pessoa dona dele saiu do workspace."
    : "O token vale, mas não permite o que o agente pediu: falta o escopo, o seu papel não permite, o workspace está suspenso ou há termos novos para aceitar.";

/** O que conferir quando nada chega. */
export const CAUSES: Record<Way, string[]> = {
  oauth: [
    "O endereço no cliente termina em /mcp e é o deste Draw.",
    "Você chegou à tela do Draw e escolheu Autorizar. Se não, peça para entrar de novo no cliente.",
    "Você autorizou neste workspace, e não em outro.",
    "O cliente não tem um cabeçalho Authorization configurado: com ele, alguns não tentam a autorização.",
  ],
  token: [
    "O token foi colado inteiro, começando em draw_, sem espaço nem aspas a mais.",
    "O token é deste workspace, e não de outro.",
    "O cliente foi aberto no mesmo terminal em que a variável DRAW_TOKEN foi criada.",
    "O endereço no cliente termina em /mcp e é o deste Draw.",
    "O cliente foi reiniciado depois da configuração.",
  ],
  rest: [
    "O token foi colado inteiro, começando em draw_, sem espaço nem aspas a mais.",
    "O token é deste workspace, e não de outro.",
    "O agente enxerga a variável DRAW_TOKEN e manda o cabeçalho Authorization: Bearer.",
    "O agente consegue acessar a internet: alguns pedem que você libere o endereço.",
  ],
};

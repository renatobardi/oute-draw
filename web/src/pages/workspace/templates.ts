// Modelos do "Novo desenho": cenas fixas (o conteúdo real vem nas Fases 1.1 e 1.3).
// Os elementos são parciais; o motor os completa em `restoreScene` antes de gravar.

import { CONNECTOR, INK, ROLE_COLORS } from "../../dsl/colors.ts";

type Role = "external" | "service" | "security" | "data" | "messaging" | "highlight";

// Traço e preenchimento de cada papel: os mesmos do editor e dos diagramas, de `dsl/colors.ts`.
const pair = (c: { stroke: string; soft: string }): [string, string] => [c.stroke, c.soft];
const COLORS: Record<Role, [string, string]> = {
  external: pair(ROLE_COLORS.externo),
  service: pair(ROLE_COLORS.servico),
  security: pair(ROLE_COLORS.seguranca),
  data: pair(ROLE_COLORS.dados),
  messaging: pair(ROLE_COLORS.mensageria),
  highlight: pair(ROLE_COLORS.destaque),
};
const FONT_SIZE = 16;
const base = { strokeWidth: 1, roughness: 0, fillStyle: "solid", opacity: 100 };

const textWidth = (text: string) => {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * FONT_SIZE * 0.6;
  ctx.font = `${FONT_SIZE}px Helvetica, sans-serif`;
  return ctx.measureText(text).width;
};

const text = (value: string, cx: number, cy: number) => {
  const width = Math.ceil(textWidth(value));
  const height = FONT_SIZE * 1.25;
  return { type: "text", x: cx - width / 2, y: cy - height / 2, width, height, text: value, originalText: value, fontSize: FONT_SIZE, fontFamily: 2, textAlign: "center", verticalAlign: "middle", lineHeight: 1.25, strokeColor: INK, ...base };
};

const box = (role: Role, x: number, y: number, width: number, height: number) => ({
  type: "rectangle",
  x,
  y,
  width,
  height,
  strokeColor: COLORS[role][0],
  backgroundColor: COLORS[role][1],
  roundness: { type: 3 },
  ...base,
});

const node = (role: Role, label: string, x: number, y: number, width = 160, height = 64) => [
  box(role, x, y, width, height),
  text(label, x + width / 2, y + height / 2),
];

const line = (x1: number, y1: number, x2: number, y2: number, arrow = true, dashed = false) => ({
  type: arrow ? "arrow" : "line",
  x: x1,
  y: y1,
  width: Math.abs(x2 - x1),
  height: Math.abs(y2 - y1),
  points: [
    [0, 0],
    [x2 - x1, y2 - y1],
  ],
  endArrowhead: arrow ? "triangle" : null,
  strokeColor: CONNECTOR,
  ...base,
  strokeStyle: dashed ? "dashed" : "solid",
});

export interface Template {
  id: string;
  name: string;
  hint: string;
  elements: () => object[];
}

export const TEMPLATES: Template[] = [
  {
    id: "architecture",
    name: "Arquitetura",
    hint: "Serviços, grupos e dados",
    elements: () => [
      ...node("external", "Navegador", 0, 80),
      box("service", 240, 20, 440, 190),
      text("Servidor", 300, 45),
      ...node("security", "Login", 270, 80),
      ...node("service", "Aplicação", 490, 80),
      ...node("data", "Banco de dados", 490, 280),
      line(160, 112, 270, 112),
      line(430, 112, 490, 112),
      line(570, 144, 570, 280),
    ],
  },
  {
    id: "flow",
    name: "Fluxo",
    hint: "Etapas e decisões",
    elements: () => [
      ...node("external", "Pedido", 0, 0),
      { ...box("messaging", 250, -20, 180, 104), type: "diamond", roundness: { type: 2 } },
      text("Aprovado?", 340, 32),
      ...node("data", "Seguir", 520, 0),
      ...node("security", "Revisar", 260, 190),
      line(160, 32, 250, 32),
      line(430, 32, 520, 32),
      line(340, 84, 340, 190),
    ],
  },
  {
    id: "sequence",
    name: "Sequência",
    hint: "Chamadas entre participantes",
    elements: () => [
      ...node("external", "Pessoa", 0, 0, 140, 48),
      ...node("service", "API", 260, 0, 140, 48),
      ...node("data", "Banco", 520, 0, 140, 48),
      line(70, 48, 70, 340, false, true),
      line(330, 48, 330, 340, false, true),
      line(590, 48, 590, 340, false, true),
      line(70, 110, 330, 110),
      text("pedido", 200, 92),
      line(330, 170, 590, 170),
      text("consulta", 460, 152),
      line(590, 230, 330, 230, true, true),
      text("dados", 460, 212),
      line(330, 290, 70, 290, true, true),
      text("resposta", 200, 272),
    ],
  },
  {
    id: "data-model",
    name: "Modelo de dados",
    hint: "Entidades e relações",
    elements: () => [
      box("data", 0, 0, 200, 140),
      text("Usuário", 100, 24),
      line(0, 48, 200, 48, false),
      text("id · nome · e-mail", 100, 90),
      box("data", 340, 0, 200, 140),
      text("Desenho", 440, 24),
      line(340, 48, 540, 48, false),
      text("id · título · dono", 440, 90),
      line(200, 90, 340, 90),
      text("1 : N", 270, 72),
    ],
  },
  {
    id: "roadmap",
    name: "Roadmap",
    hint: "Fases, marcos e gates",
    elements: () => [
      ...node("service", "Descoberta", 0, 0, 180, 40),
      ...node("highlight", "Construção", 150, 70, 240, 40),
      ...node("data", "Entrega", 360, 140, 220, 40),
      line(0, 220, 580, 220),
      text("Fase 1", 90, 240),
      text("Fase 2", 270, 240),
      text("Fase 3", 470, 240),
    ],
  },
  {
    id: "retro",
    name: "Retro",
    hint: "Bom, a melhorar, ações",
    elements: () => [
      box("data", 0, 0, 200, 320),
      text("Bom", 100, 28),
      box("messaging", 224, 0, 200, 320),
      text("A melhorar", 324, 28),
      box("highlight", 448, 0, 200, 320),
      text("Ações", 548, 28),
    ],
  },
];

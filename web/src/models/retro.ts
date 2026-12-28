import { box, group, node, type Role } from "./build.ts";
import type { Model } from "./types.ts";

// Cada coluna é o título preso à sua caixa e o corpo embaixo, agrupados: a coluna anda inteira (#415).
const column = (role: Role, title: string, x: number) => group([...node(role, title, x, 0, 200, 56), box(role, x, 56, 200, 264)]);

const model: Model = {
  id: "retro",
  order: 60,
  name: "Retro",
  hint: "Bom, a melhorar, ações",
  stage: "operar-encerrar",
  keywords: ["retrospectiva", "retro", "bom", "melhorar", "ações", "time"],
  elements: () => [...column("dados", "Bom", 0), ...column("mensageria", "A melhorar", 224), ...column("destaque", "Ações", 448)],
};

export default model;

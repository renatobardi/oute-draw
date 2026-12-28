import { connect, group, node } from "./build.ts";
import type { Model } from "./types.ts";

// Cada entidade são duas caixas agrupadas, o nome e os atributos, para os dois textos ficarem presos (#415).
const entity = (name: string, attributes: string, x: number) => {
  const head = node("dados", name, x, 0, 200, 48);
  const body = node("dados", attributes, x, 48, 200, 92);
  return { elements: group([...head, ...body]), body: body[0] };
};

const model: Model = {
  id: "data-model",
  order: 40,
  name: "Modelo de dados",
  hint: "Entidades e relações",
  stage: "desenhar",
  keywords: ["dados", "entidades", "tabelas", "relações", "banco", "er"],
  elements: () => {
    const user = entity("Usuário", "id · nome · e-mail", 0);
    const drawing = entity("Desenho", "id · título · dono", 340);
    const relation = connect(user.body, drawing.body, "1 : N");
    return [...user.elements, ...drawing.elements, ...relation];
  },
};

export default model;

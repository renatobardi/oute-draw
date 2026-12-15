// Diagramas gerados para os testes do layout e do estilo, sempre iguais (semente fixa).

/** `n` ligações de um nó para ele mesmo. */
export const loops = (n: number) => `a\n${"a > a : x\n".repeat(n)}`;

/** Um nó no meio de `n`, com ida e volta para cada um. */
export const hub = (n: number) => `p\n${Array.from({ length: n }, (_, i) => `n${i}\np > n${i}\nn${i} > p : x\n`).join("")}`;

const lehmer = (seed: number) => {
  let state = seed;
  return (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
};

/** `nodes` nós e `edges` ligações quaisquer entre eles. */
export const scattered = (nodes: number, edges: number) => {
  const next = lehmer(7);
  const lines = Array.from({ length: nodes }, (_, i) => `n${i}`);
  for (let i = 0; i < edges; i++) lines.push(`n${next(nodes)} > n${next(nodes)}`);
  return lines.join("\n");
};

/** Nomes curtos e compridos, dois grupos, ligações quaisquer; até `spread` nós além de 4. */
export const random = (seed: number, spread = 8) => {
  const next = lehmer(seed);
  const ids = Array.from({ length: 4 + next(spread) }, (_, i) => `n${i}`);
  const lines = ids.map((id) => [`${id} "serviço ${id}" [icone: cubo]`, `${id} "Um nome bem comprido de serviço de autenticação ${id}"`, id, id][next(4)]);
  const start = next(ids.length);
  const middle = start + next(ids.length - start);
  const body = [...lines.slice(0, start), 'grupo "Um grupo de nome bem comprido" {', ...lines.slice(start, middle), "}", 'grupo "G2" {', ...lines.slice(middle), "}"];
  for (let i = 0; i < ids.length + next(8); i++) body.push(`${ids[next(ids.length)]} > ${ids[next(ids.length)]}${next(2) === 0 ? " : um nome de ligação muito comprido mesmo" : ""}`);
  return body.join("\n");
};

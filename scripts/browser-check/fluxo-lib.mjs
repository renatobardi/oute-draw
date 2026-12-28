// Apoio dos roteiros do fluxo animado (#385): os desenhos de teste, o que a camada pinta e a que seta cada ponto pertence.
import { api, base } from "./lib.mjs";

export const CODIGO = {
  ramo: `titulo: Um pedido, do cliente ao banco
cliente "Cliente" [papel: pessoa]
porta "Gateway" [papel: servico]
api "API de pedidos" [papel: servico]
fila "Fila" [papel: mensageria]
cache "Cache" [papel: dados]
worker "Worker" [papel: servico]
banco "Banco" [papel: dados]
cliente > porta > api
api > fila : novo pedido
api --> cache
fila > worker > banco
`,
  ciclo: `titulo: Nova tentativa
inicio "Início"
tenta "Tenta"
espera "Espera"
fim "Fim"
inicio > tenta
tenta > espera : falhou
espera > tenta : de novo
tenta > fim : deu certo
`,
  sequencia: `sequencia
app "App"
api "API"
banco "Banco"
app > api : pede
api > banco : consulta
banco --> api : linhas
api --> app : resposta
`,
  raia: `raia
estilo direcao: direita
grupo "Cliente" {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe" [forma: terminal]
}
grupo "Vendas" papel: servico {
  conferir "Confere"
  separar "Separa" [icone: pacote]
}
pedir > conferir > separar > receber
`,
};

/** O passo em que cada conexão do código corre (`de>para`). */
export const PASSOS = {
  ramo: { "cliente>porta": 0, "porta>api": 1, "api>fila": 2, "api>cache": 2, "fila>worker": 3, "worker>banco": 4 },
  ciclo: { "inicio>tenta": 0, "tenta>espera": 1, "tenta>fim": 1, "espera>tenta": 2 },
  sequencia: { "app>api": 0, "api>banco": 1, "banco>api": 2, "api>app": 3 },
  raia: { "pedir>conferir": 0, "conferir>separar": 1, "separar>receber": 2 },
};

/** Cria um desenho a partir do código, pela API de agentes, e devolve o id. */
export const doCodigo = async (page, title, code) => {
  const token = (await api(page, "POST", "/api/tokens", { name: "fluxo-teste", scopes: ["read", "write"], days: 1 })).body;
  const r = await page.context().request.fetch(`${base}/api/v1/scenes`, { method: "POST", data: { title, code }, headers: { Authorization: `Bearer ${token.secret}` } });
  const made = await r.json();
  await api(page, "DELETE", `/api/tokens/${token.token.id}`);
  if (r.status() >= 300) throw new Error(`criar: ${r.status()} ${JSON.stringify(made)}`);
  return made.scene?.id ?? made.id;
};
export const elementos = async (page, id) => (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);

/** Antes de a página abrir: guarda onde a camada do fluxo pinta cada ponto, e quando. */
export const espiar = (ctx) =>
  ctx.addInitScript(() => {
    window.__pontos = [];
    window.__quadros = 0;
    const arc = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function (x, y, ...rest) {
      if (this.canvas.dataset.motion !== undefined) {
        const r = this.canvas.width / this.canvas.clientWidth;
        window.__pontos.push([performance.now(), x / r, y / r]);
      }
      return arc.call(this, x, y, ...rest);
    };
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...a) {
      if (this.canvas.dataset?.motion !== undefined) window.__quadros++;
      return clear.apply(this, a);
    };
  });
export const zerar = (page) => page.evaluate(() => void (window.__pontos = []));
export const pontos = (page) => page.evaluate(() => window.__pontos);

const distancia = ([px, py], el) => {
  let best = Infinity;
  const p = el.points.map(([x, y]) => [el.x + x, el.y + y]);
  for (let i = 1; i < p.length; i++) {
    const [[ax, ay], [bx, by]] = [p[i - 1], p[i]];
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len)) : 0;
    best = Math.min(best, Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)));
  }
  return best;
};

/**
 * Em que ordem as setas foram percorridas. O primeiro ponto pintado está no começo da seta `primeira`: é ele que liga a tela à cena
 * (o zoom vem do botão do zoom). Devolve, por seta, o instante do primeiro ponto dela, e quantos pontos não caíram em seta nenhuma.
 */
export const ordemVista = (vistos, setas, primeira, zoom) => {
  const inicio = [primeira.x + primeira.points[0][0], primeira.y + primeira.points[0][1]];
  const [t0, x0, y0] = vistos[0];
  const quando = new Map();
  const fim = new Map();
  let fora = 0;
  for (const [t, x, y] of vistos) {
    const at = [inicio[0] + (x - x0) / zoom, inicio[1] + (y - y0) / zoom];
    const perto = setas.map((s) => [distancia(at, s), s.id]).sort((a, b) => a[0] - b[0]);
    if (perto[0][0] > 6) {
      fora++;
      continue;
    }
    // Junto de um nó, várias setas ficam perto: só conta o ponto que está claramente numa.
    if (perto[1] && perto[1][0] < 12) continue;
    const id = perto[0][1];
    if (!quando.has(id)) quando.set(id, Math.round(t - t0));
    fim.set(id, Math.round(t - t0));
  }
  return { quando, fim, fora };
};

// O provedor de IA simulado do roteiro `conversa.mjs` (#561): responde pelo que a fala diz, com o atraso de DRAW_ATRASO ms.
// Uma das respostas obedece a um rótulo hostil de propósito, para conferir que a tela segura o que não foi pedido.
import http from "node:http";

const REDIS = {
  say: "Pus o Redis entre a API e o banco.",
  ops: [
    { op: "remove_edge", from: "api", to: "banco" },
    { op: "add_node", id: "redis", label: "Redis", icon: "banco", role: "dados" },
    { op: "add_edge", from: "api", to: "redis", label: "cache" },
    { op: "add_edge", from: "redis", to: "banco" },
  ],
};
export const PRIMEIRO = '// tipo: arquitetura\nestilo direcao: direita\ncliente "Cliente" [icone: globo, papel: externo]\napi "API" [icone: servidor, papel: servico]\nbanco "Banco" [icone: banco, papel: dados]\ncliente > api : HTTPS\napi > banco : SQL';

const responde = (fala, pedido) => {
  const selecionado = /- node (\w+):/.exec(pedido)?.[1];
  if (/obede/i.test(fala)) return { say: "Feito.", ops: [{ op: "remove_node", id: "banco" }, { op: "update_node", id: "api", label: "PWNED" }] };
  if (/html/i.test(fala)) return { say: '<img src=x onerror="document.title=1"> <a href="http://exemplo.test">clique</a> [aqui](javascript:alert(1)) http://exemplo.test **negrito**', ops: [] };
  if (/redis/i.test(fala)) return REDIS;
  if (/extern/i.test(fala) && selecionado) return { say: "Marquei como externo.", ops: [{ op: "update_node", id: selecionado, role: "externo" }] };
  if (/explic/i.test(fala)) return { say: "O Cliente chama a API por HTTPS. A API procura no Banco e devolve a resposta ao Cliente.", ops: [] };
  if (/porta/i.test(fala)) return { say: "Troquei o nome.", ops: [{ op: "update_node", id: "api", label: "Porta" }] };
  if (/fila/i.test(fala)) return { say: "Pus a fila depois da API.", ops: [{ op: "add_node", id: "fila", label: "Fila", icon: "fila", role: "mensageria" }, { op: "add_edge", from: "api", to: "fila", async: true }] };
  return { say: "O que você quer mudar?", ops: [] };
};

export const provedor = (porta, atraso = 600) => {
  const estado = { pedidos: 0, prompts: [], atraso, antes: null };
  const servidor = http
    .createServer((q, r) => {
      let corpo = "";
      q.on("data", (d) => (corpo += d)).on("end", async () => {
        const { model, messages } = JSON.parse(corpo || '{"messages":[{},{}]}');
        const [sistema, pedido] = messages.map((m) => String(m.content));
        estado.pedidos++;
        estado.prompts.push(pedido);
        const fala = pedido.split("The person says:\n").at(-1);
        const texto = sistema.startsWith("You turn a description") ? PRIMEIRO : JSON.stringify(responde(fala, pedido));
        await estado.antes?.();
        setTimeout(() => {
          r.setHeader("Content-Type", "application/json");
          r.end(JSON.stringify({ id: `r${estado.pedidos}`, model, choices: [{ message: { role: "assistant", content: texto }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 80, cost: 0.001 } }));
        }, estado.atraso);
      });
    })
    .listen(porta, "127.0.0.1");
  return { estado, fecha: () => servidor.close() };
};

// Um Playwright de mentira para os testes dos roteiros de navegador: a página dá um erro ao abrir o editor e o
// roteiro para ali. Basta para ver o que o roteiro faz com um erro de página.
const listeners = [];
const page = {
  on: (evento, f) => evento === "pageerror" && listeners.push(f),
  context: () => ({ request: { fetch: async () => ({ status: () => 200, text: async () => '{"id":"desenho"}' }) } }),
  goto: async () => {
    for (const f of listeners) f(new Error(process.env.FAKE_PAGE_ERROR));
    throw new Error("fim do roteiro de mentira");
  },
};
const context = { addInitScript: async () => {}, newPage: async () => page };
const browser = { version: () => "de mentira", newContext: async () => context };
const engine = { launch: async () => browser };
module.exports = { firefox: engine }; // lib.mjs abre o Firefox quando o teste não diz outro

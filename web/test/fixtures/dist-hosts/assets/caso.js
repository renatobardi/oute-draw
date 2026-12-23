// Formas em que um host aparece num pacote construído (test/dist-hosts.test.mjs).
const direto = "https://a.exemplo.test/caminho";
const socket = `wss://B.exemplo.test:8443/ws`;
const escapado = "http:\/\/c.exemplo.test\/x";
const regex = /^https:\/\/d\.exemplo\.test\/(\w+)/;
const montado = `https://${direto}`; // sem host escrito: não entra
const local = "http://localhost:8080";
export { direto, socket, escapado, regex, montado, local };

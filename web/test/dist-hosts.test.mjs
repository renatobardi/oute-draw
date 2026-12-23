// O que foi construído em dist/ não cita host de fora além dos listados aqui. Roda depois do build
// (no CI: `npm run build` e então `npm test`). Um host novo falha o teste: quem o trouxe decide se ele
// é só texto (entra na lista, com o motivo) ou se o app passaria a falar com ele (não entra: a política
// de conteúdo do app, em internal/server/headers.go, só aceita a própria origem).
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));

/** Nomes de formato (XML, SVG, Office, PDF, grafo): identificam o formato, nunca são buscados. */
const NAMESPACES = ["www.w3.org", "schemas.openxmlformats.org", "schemas.microsoft.com", "purl.org", "www.eclipse.org", "jspdf.default.namespaceuri"];

/** Endereços em mensagem de erro, comentário de licença ou texto de ajuda das bibliotecas: só texto. */
const TEXT = [
  "github.com",
  "chevrotain.io",
  "mermaid.js.org",
  "gitbrent.github.io",
  "tiptap.dev",
  "tailwindcss.com",
  "stuk.github.io",
  "rolldown.rs",
  "react.dev",
  "prosemirror.net",
  "langium.org",
  "en.wikipedia.org",
];

/** O exemplo que o campo "Endereço" de um link mostra vazio (web/src/editor/LinkDialog.tsx). */
const OWN = ["exemplo.com"];

/**
 * Presentes no pacote da biblioteca de canvas, não chamados pelo app; a política de conteúdo bloqueia.
 * São os serviços e as telas dela (colaboração, biblioteca pública, IA, ajuda, redes), que a interface
 * do Draw não mostra, e o visualizador de PDF que a biblioteca de PDF só carrega num modo que o app não usa.
 */
const BUNDLED_NOT_CALLED = [
  "plus.excalidraw.com",
  "libraries.excalidraw.com",
  "json.excalidraw.com",
  "oss-collab.excalidraw.com",
  "oss-ai.excalidraw.com",
  "app.excalidraw.com",
  "docs.excalidraw.com",
  "us-central1-excalidraw-room-persistence.cloudfunctions.net",
  "excalidraw-room-persistence.firebaseio.com",
  "discord.gg",
  "cdnjs.cloudflare.com",
];

/**
 * Sites que a biblioteca de canvas emolduraria num elemento de incorporação (vídeo, post, trecho de
 * código) gravado no desenho. A política do app não emoldura nada (`frame-src 'none'`) e não carrega
 * script de fora, então nenhum deles é buscado.
 */
const BUNDLED_EMBEDS = [
  "www.youtube.com",
  "youtube.com",
  "player.vimeo.com",
  "www.figma.com",
  "gist.github.com",
  "twitter.com",
  "x.com",
  "platform.twitter.com",
  "reddit.com",
  "embed.reddit.com",
  "giphy.com",
];

const ACCEPTED = new Set([...NAMESPACES, ...TEXT, ...OWN, ...BUNDLED_NOT_CALLED, ...BUNDLED_EMBEDS]);

// `https://host`, `wss://host` e as formas escapadas de dentro de texto e de expressão regular
// (`https:\/\/host`, `https:\\/\\/gist\.github\.com`).
const URL_HOST = /\b(?:https?|wss?):(?:\\{0,2}\/){2}((?:[A-Za-z0-9-]+(?:\\{0,2}\.))*[A-Za-z0-9-]+)/g;

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(?:js|mjs|css|html|svg|json|webmanifest)$/.test(entry.name) ? [path] : [];
  });

/** Host → arquivos de `dir` que o citam. */
export const hostsIn = (dir) => {
  const found = new Map();
  for (const file of files(dir)) {
    for (const match of readFileSync(file, "utf8").matchAll(URL_HOST)) {
      const host = match[1].replaceAll("\\", "").toLowerCase();
      if (!host.includes(".")) continue; // `http://localhost`, ou o começo de um endereço montado em tempo de execução
      found.set(host, (found.get(host) ?? new Set()).add(file.slice(dir.length)));
    }
  }
  return found;
};

const built = existsSync(join(dist, "index.html"));

test("o dist não cita host de fora além da lista aceita", { skip: !built && !process.env.CI && "web/dist não foi construído (npm run build)" }, () => {
  assert.ok(built, "web/dist não foi construído: no CI o build roda antes dos testes");
  const found = hostsIn(dist);
  const unknown = [...found].filter(([host]) => !ACCEPTED.has(host)).map(([host, where]) => `${host} (${[...where].slice(0, 3).join(", ")})`);
  assert.deepEqual(unknown, [], `host de fora novo no dist:\n${unknown.join("\n")}`);
  // A lista não guarda host que saiu do pacote: assim ela continua dizendo o que há nele.
  const gone = [...ACCEPTED].filter((host) => !found.has(host));
  assert.deepEqual(gone, [], `host da lista aceita que não está mais no dist (tire da lista): ${gone.join(", ")}`);
});

test("o index.html do dist não traz script nem estilo escritos na página, nem recurso de fora", { skip: !built && !process.env.CI && "web/dist não foi construído (npm run build)" }, () => {
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
  assert.ok(scripts.length >= 2, "o index.html tem o script do tema e o do app");
  for (const [tag, attrs, body] of scripts) {
    assert.match(attrs, /\bsrc="\/assets\/[^"]+"/, `script sem arquivo de /assets/: ${tag.slice(0, 80)}`);
    assert.equal(body.trim(), "", `script escrito na página: ${tag.slice(0, 80)}`);
  }
  assert.doesNotMatch(html, /<style\b/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "atributo de evento escrito na página");
  for (const [, url] of html.matchAll(/\b(?:src|href)="([^"]*)"/g)) assert.match(url, /^\/(?!\/)/, `recurso fora da própria origem: ${url}`);
  // O script do tema é comum (não módulo, sem async nem defer): roda antes da primeira pintura.
  const boot = scripts.find(([, attrs]) => /theme-boot-/.test(attrs));
  assert.ok(boot, "falta o script do tema");
  assert.doesNotMatch(boot[1], /\b(?:type|async|defer)\b/);
});

test("a varredura acha o host nas formas em que ele aparece no pacote", () => {
  const dir = fileURLToPath(new URL("./fixtures/dist-hosts/", import.meta.url));
  assert.deepEqual([...hostsIn(dir).keys()].sort(), ["a.exemplo.test", "b.exemplo.test", "c.exemplo.test", "d.exemplo.test", "e.exemplo.test"]);
});

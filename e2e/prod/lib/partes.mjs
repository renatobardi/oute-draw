// Como o CI reparte as suítes em partes que rodam ao mesmo tempo (#604). Cada parte tem app e banco próprios; as
// suítes `always` (02, que cria o workspace do teste, e 99, que o exclui) entram em todas.
// Os pesos são os segundos de cada suíte medidos num app local; só servem para equilibrar as partes, e uma suíte nova
// sem peso conta como `PADRAO`. Quem confere que nenhuma suíte ficou de fora é o `resumo` (e2e/ci.sh).
export const PESOS = {
  "01-sem-login": 10,
  "03-desenhos": 45,
  "04-colecoes": 12,
  "05-lixeira": 6,
  "06-arquivos": 9,
  "07-editor": 100,
  "08-paineis": 55,
  "09-historico": 6,
  "10-comentarios": 8,
  "11-compartilhar": 9,
  "12-convidado": 38,
  "13-membros": 12,
  "14-tokens": 4,
  "15-configuracoes": 35,
  "16-perfil": 12,
  "17-dados": 3,
  "18-integracoes": 9,
  "19-duas-contas": 20,
  "20-login": 16,
};
export const PADRAO = 30;

/** Reparte os ids em `total` partes, sempre pondo a próxima suíte (da mais pesada) na parte mais leve. */
export const partir = (ids, total) => {
  const parts = Array.from({ length: total }, () => ({ ids: [], peso: 0 }));
  const peso = (id) => PESOS[id] ?? PADRAO;
  for (const id of [...ids].sort((a, b) => peso(b) - peso(a) || a.localeCompare(b))) {
    const lightest = parts.reduce((m, p) => (p.peso < m.peso ? p : m));
    lightest.ids.push(id);
    lightest.peso += peso(id);
  }
  return parts.map((p) => p.ids.sort());
};

/** "2/3" → { n: 2, total: 3 }; vazio → null; qualquer outra coisa é erro. */
export const parseParte = (text) => {
  if (!text) return null;
  const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text);
  if (!m || Number(m[1]) > Number(m[2])) throw new Error(`E2E_PARTE tem de ser "n/total", com n entre 1 e total: ${text}`);
  return { n: Number(m[1]), total: Number(m[2]) };
};

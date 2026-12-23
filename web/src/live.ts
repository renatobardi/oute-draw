// O que o convidado diz de si ao abrir a conexão ao vivo. O navegador não deixa pôr cabeçalho num WebSocket, e o
// que vai no endereço fica em log de acesso: a prova da senha e o nome vão como "subprotocolos", ao lado do nome
// que o servidor aceita (liveProtocol em internal/server/auth.go).

/** Os subprotocolos da conexão ao vivo de um convidado. Um subprotocolo só leva letras, dígitos e alguns sinais: o nome vai em base64url. */
export const liveProtocols = (guestName: string, access: string): string[] => {
  const name = btoa(String.fromCharCode(...new TextEncoder().encode(guestName)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return ["oute-draw", `name.${name}`, ...(access ? [`access.${access}`] : [])];
};

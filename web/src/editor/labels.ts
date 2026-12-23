// Textos calculados dos painéis e da barra da chamada. Sem React, para o teste rodar no Node.

/** Tempo de chamada: `04:12`, ou `1:02:03` passada uma hora. */
export const callClock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const rest = `${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`;
  return hours ? `${hours}:${rest}` : rest;
};

const GUEST_MARK = " (convidado)";

/** O nome de quem está no desenho, como a presença mostra: o convidado de um link sai marcado. */
export const peerLabel = (peer: { name: string; guest?: boolean | null }): string =>
  peer.guest === true && !peer.name.endsWith(GUEST_MARK) ? peer.name + GUEST_MARK : peer.name;

/** O nome ao lado do selo "convidado": sem a marca que o servidor já pôs nele, para não dizer duas vezes. */
export const besideBadge = (c: { authorName: string; guest?: boolean | null }): string =>
  c.guest === true && c.authorName.endsWith(GUEST_MARK) ? c.authorName.slice(0, -GUEST_MARK.length) : c.authorName;

/** O círculo de um convidado na presença: borda tracejada, para não passar por quem tem conta. */
export const GUEST_AVATAR = "border-dashed !border-muted-foreground";

/** As iniciais de um nome, para o círculo de quem está presente. */
export const initials = (name: string): string =>
  name
    .replace(/\s*\(convidado\)$/, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0])
    .join("")
    .toUpperCase();

export const people = (n: number): string => `${n} ${n === 1 ? "pessoa" : "pessoas"}`;

/** A validade de um link de compartilhamento, como a lista mostra. */
export const expiryLabel = (expiresAt: string | null | undefined, now: number): string => {
  if (!expiresAt) return "sem validade";
  const left = new Date(expiresAt).getTime() - now;
  if (left <= 0) return "expirado";
  const days = Math.ceil(left / 86_400_000);
  return `expira em ${days} ${days === 1 ? "dia" : "dias"}`;
};

/** Onde começa uma caixa flutuante de altura conhecida, sem passar das bordas (12 px de folga). */
export const popoverTop = (wanted: number, height: number, windowHeight: number): number => Math.max(12, Math.min(wanted, windowHeight - height - 12));

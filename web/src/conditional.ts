// Pedido condicional das listas (#496): o `ETag` fica preso ao próprio dado recebido. Quem manda de
// volta o que já tem na tela recebe 304 e o mesmo objeto, e o React não refaz nada.
const tags = new WeakMap<object, string>();

export const ifNoneMatch = (have: unknown): Record<string, string> => {
  const tag = typeof have === "object" && have !== null ? tags.get(have) : undefined;
  return tag ? { "If-None-Match": tag } : {};
};

/** `have` se a resposta é 304; senão, o corpo lido, com o `ETag` dele guardado. */
export const readAnswer = async <T>(res: { status: number; headers: { get: (name: string) => string | null } }, have: T | undefined, read: () => Promise<T>): Promise<T> => {
  if (res.status === 304 && have !== undefined) return have;
  const data = await read();
  const tag = res.headers.get("ETag");
  if (tag && typeof data === "object" && data !== null) tags.set(data, tag);
  return data;
};

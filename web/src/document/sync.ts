// O documento de um desenho, em dia com o servidor e com quem mais está nele. O conteúdo é um CRDT
// (Yjs): mudanças de várias pessoas se juntam em qualquer ordem, e repetir uma não faz mal.
//
//  - ao vivo: cada mudança vai pelo socket para quem está com o documento aberto;
//  - gravação: as mesmas mudanças, juntas, vão por HTTP para o registro do servidor.
//
// Sem DOM: os testes rodam isto direto no Node.
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as Y from "yjs";

export type DocState = "loading" | "failed" | "ready";
export type DocSaveState = "saved" | "dirty" | "saving" | "error";

export interface DocStore {
  load(): Promise<{ updates: string[]; last: number }>;
  append(update: Uint8Array, keepalive?: boolean): Promise<void>;
  /** Troca o registro até `last` por um só, equivalente. */
  compact(last: number, update: Uint8Array): Promise<void>;
}

export interface DocHooks {
  send(msg: { t: string; to?: string; [k: string]: unknown }): void;
  onState(state: DocState): void;
  onSave(state: DocSaveState): void;
  onNotice(message: string): void;
}

const SAVE_DELAY = 1200;
const RETRY_DELAY = 5000;
/** Quem saiu pode não ter gravado o que já tinha mandado ao vivo: quem fica confere. */
const LEAVE_DELAY = 2000;
/** A partir de quantos registros quem abre junta tudo num só. */
export const COMPACT_AT = 100;

/** Origem das mudanças que vieram de fora: não voltam para a rede. */
const REMOTE = Symbol("remote");

export const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Aplica em `doc` e devolve só o que era novo para ele. */
const applyNew = (doc: Y.Doc, update: Uint8Array) => {
  const fresh: Uint8Array[] = [];
  const collect = (u: Uint8Array) => fresh.push(u);
  doc.on("update", collect);
  try {
    Y.applyUpdate(doc, update, REMOTE);
  } finally {
    doc.off("update", collect);
  }
  return fresh;
};

export class DocSync {
  readonly doc = new Y.Doc();
  readonly awareness = new Awareness(this.doc);

  /** Mudanças daqui que o servidor ainda não confirmou. */
  private pending: Uint8Array[] = [];
  private inFlight: Uint8Array | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private leaveTimer: ReturnType<typeof setTimeout> | undefined;
  private failed = false;
  private loaded = false;
  private disposed = false;
  private checking = false;
  private changedAgain = false;
  /** Cursores que cada pessoa da sala mandou, para tirar quando ela sai. */
  private cursors = new Map<string, Set<number>>();

  private store: DocStore;
  private canEdit: boolean;
  private hooks: DocHooks;

  constructor(store: DocStore, canEdit: boolean, hooks: DocHooks) {
    this.store = store;
    this.canEdit = canEdit;
    this.hooks = hooks;
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || !this.canEdit || this.disposed) return;
      this.hooks.send({ t: "doc", u: toBase64(update) });
      this.pending.push(update);
      this.scheduleSave();
    });
    this.awareness.on("update", ({ added, updated, removed }: Record<"added" | "updated" | "removed", number[]>, origin: unknown) => {
      if (origin === REMOTE || !this.canEdit || this.disposed) return;
      const mine = [...added, ...updated, ...removed].filter((id) => id === this.doc.clientID);
      if (mine.length) this.hooks.send({ t: "doc-cursor", u: toBase64(encodeAwarenessUpdate(this.awareness, mine)) });
    });
  }

  /** Ao abrir o documento e a cada reconexão: pede o que falta a quem está na sala e ao servidor. */
  start() {
    if (this.disposed) return;
    this.hooks.send({ t: "doc-sync", sv: toBase64(Y.encodeStateVector(this.doc)) });
    void this.reconcile();
  }

  /** Uma mensagem da sala. O que não dá para ler é ignorado. */
  handle(from: string, m: { t: string; [k: string]: unknown }) {
    if (this.disposed) return;
    try {
      if (m.t === "doc" && typeof m.u === "string") {
        Y.applyUpdate(this.doc, fromBase64(m.u), REMOTE);
      } else if (m.t === "doc-cursor" && typeof m.u === "string") {
        this.applyCursor(from, fromBase64(m.u));
      } else if (m.t === "doc-sync" && typeof m.sv === "string") {
        this.answer(from, fromBase64(m.sv), m.reply === true);
      }
    } catch {
      // Mensagem estragada: o que ela traria vem na próxima conferência com o servidor.
    }
  }

  private answer(to: string, theirs: Uint8Array, isReply: boolean) {
    if (this.canEdit) {
      this.hooks.send({ t: "doc", to, u: toBase64(Y.encodeStateAsUpdate(this.doc, theirs)) });
      this.hooks.send({ t: "doc-cursor", to, u: toBase64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) });
    }
    if (!isReply) this.hooks.send({ t: "doc-sync", to, reply: true, sv: toBase64(Y.encodeStateVector(this.doc)) });
  }

  private applyCursor(from: string, update: Uint8Array) {
    const seen = this.cursors.get(from) ?? new Set<number>();
    const note = ({ added, updated }: { added: number[]; updated: number[] }) => {
      for (const id of [...added, ...updated]) seen.add(id);
    };
    this.awareness.on("update", note);
    try {
      applyAwarenessUpdate(this.awareness, update, REMOTE);
    } finally {
      this.awareness.off("update", note);
    }
    this.cursors.set(from, seen);
  }

  peerLeft(id: string) {
    const seen = this.cursors.get(id);
    if (seen) removeAwarenessStates(this.awareness, [...seen], REMOTE);
    this.cursors.delete(id);
    if (!this.canEdit || !this.loaded) return;
    clearTimeout(this.leaveTimer);
    this.leaveTimer = setTimeout(() => void this.reconcile(), LEAVE_DELAY);
  }

  /** O registro mudou no servidor sem passar pela sala. Avisos em sequência não viram um pedido cada um. */
  async storedChanged(): Promise<void> {
    this.changedAgain = true;
    if (this.checking) return;
    this.checking = true;
    try {
      while (this.changedAgain && !this.disposed) {
        this.changedAgain = false;
        await this.reconcile();
      }
    } finally {
      this.checking = false;
    }
  }

  /** Junta o que o servidor tem com o que está aqui, e deixa para gravar o que só está aqui. */
  async reconcile(): Promise<void> {
    clearTimeout(this.loadTimer);
    if (!this.loaded) this.hooks.onState("loading");
    let log: { updates: string[]; last: number };
    try {
      log = await this.store.load();
    } catch {
      if (this.disposed) return;
      if (!this.loaded) this.hooks.onState("failed");
      this.loadTimer = setTimeout(() => void this.reconcile(), RETRY_DELAY);
      return;
    }
    if (this.disposed) return;
    const server = new Y.Doc();
    let whole = true;
    for (const u of log.updates) {
      try {
        Y.applyUpdate(server, fromBase64(u));
      } catch {
        whole = false; // um registro estragado não impede de abrir o resto
      }
    }
    const stored = Y.encodeStateAsUpdate(server);
    Y.applyUpdate(this.doc, stored, REMOTE);
    if (this.canEdit) {
      if (whole && log.updates.length >= COMPACT_AT) void this.store.compact(log.last, stored).catch(() => undefined);
      const missing = applyNew(server, Y.encodeStateAsUpdate(this.doc));
      if (missing.length) {
        this.pending = missing;
        this.scheduleSave();
      }
    }
    server.destroy();
    if (!this.loaded) {
      this.loaded = true;
      this.hooks.onState("ready");
    }
  }

  private scheduleSave() {
    if (!this.inFlight && !this.failed) this.hooks.onSave("dirty");
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), this.failed ? RETRY_DELAY : SAVE_DELAY);
  }

  /** Grava agora o que falta. */
  async flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    // A gravação em curso vê, ao terminar, que sobrou algo e continua.
    if (this.inFlight || !this.pending.length) return;
    const batch = Y.mergeUpdates(this.pending);
    this.pending = [];
    this.inFlight = batch;
    if (!this.failed) this.hooks.onSave("saving");
    try {
      await this.store.append(batch);
    } catch (e) {
      this.inFlight = null;
      this.pending.unshift(batch);
      if (!this.failed && (e as { status?: number }).status === 413) {
        this.hooks.onNotice("O documento passou do tamanho máximo e não está sendo gravado. Exporte uma cópia em Markdown.");
      }
      this.failed = true;
      this.hooks.onSave("error");
      if (!this.disposed) this.scheduleSave();
      return;
    }
    this.inFlight = null;
    this.failed = false;
    if (this.pending.length) return this.disposed ? this.flush() : this.scheduleSave();
    this.hooks.onSave("saved");
  }

  /** A página está indo embora: manda o que falta num pedido que sobrevive a ela. */
  flushOnUnload() {
    const rest = this.inFlight ? [this.inFlight, ...this.pending] : this.pending;
    if (rest.length) void this.store.append(Y.mergeUpdates(rest), true).catch(() => undefined);
  }

  async dispose() {
    this.disposed = true;
    for (const t of [this.saveTimer, this.loadTimer, this.leaveTimer]) clearTimeout(t);
    if (this.canEdit) {
      removeAwarenessStates(this.awareness, [this.doc.clientID], REMOTE);
      this.hooks.send({ t: "doc-cursor", u: toBase64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) });
    }
    await this.flush();
    this.awareness.destroy();
    this.doc.destroy();
  }
}

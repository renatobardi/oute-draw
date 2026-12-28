// The live channel of a scene: who is here, what they are changing, where they point.
// It only relays; saving goes through HTTP, so a dropped socket never loses work.

export interface Peer {
  id: string;
  name: string;
  canEdit: boolean;
  /** Entrou por um link de compartilhamento: o nome é o que a pessoa digitou. */
  guest?: boolean;
  /** O servidor diz que esta pessoa participa de chamadas. */
  call?: boolean;
}

export type ServerEvent =
  | { t: "hello"; id: string; peers: Peer[] }
  | { t: "join"; peer: Peer }
  | { t: "leave"; id: string }
  | { t: "relay"; from: string; m: { t: string; [k: string]: unknown } }
  | { t: "comments" }
  | { t: "reload" }
  /** O documento mudou no servidor (um agente gravou). Não traz o texto: quem o tem aberto busca. */
  | { t: "document" }
  | { t: "meta" };

export class Collab {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  selfId = "";

  constructor(
    private live: { openLive: () => WebSocket; liveRefused: () => void },
    private onEvent: (e: ServerEvent) => void,
    private onStatus: (online: boolean) => void,
    /** `false`: não há ao vivo (o workspace está suspenso, e o servidor recusaria sempre). */
    connected = true,
  ) {
    if (connected) this.connect();
  }

  private connect() {
    if (this.closed) return;
    const ws = this.live.openLive();
    this.ws = ws;
    let greeted = false;
    ws.onmessage = (ev) => {
      let msg: ServerEvent;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.t === "hello") {
        greeted = true;
        this.selfId = msg.id;
        this.retry = 0;
        this.onStatus(true);
      }
      this.onEvent(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onStatus(false);
      if (this.closed) return;
      if (!greeted) this.live.liveRefused();
      // Back off up to 15 s; a fresh "hello" makes the editor resync the scene.
      const delay = Math.min(15000, 500 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.connect(), delay);
    };
  }

  get online() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Sends to everyone else in the scene, or to one peer when `to` is given. */
  send(msg: { t: string; to?: string; [k: string]: unknown }) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }
}

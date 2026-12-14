// Quem da sala pode editar, pelo que o servidor anuncia. O servidor já barra o que muda o desenho
// ou o documento vindo de quem só lê; aqui a mesma regra vale de novo antes de aplicar.

/** Os mesmos tipos de `editOnly` em internal/server/ws.go. */
const EDIT_ONLY = new Set(["update", "doc", "doc-cursor"]);

interface Member {
  id: string;
  canEdit: boolean;
}

export class RoomAccess {
  private editors = new Set<string>();

  hello(peers: readonly Member[]) {
    this.editors = new Set(peers.filter((p) => p.canEdit).map((p) => p.id));
  }

  join(peer: Member) {
    if (peer.canEdit) this.editors.add(peer.id);
    else this.editors.delete(peer.id);
  }

  leave(id: string) {
    this.editors.delete(id);
  }

  /** Se uma mensagem deste tipo, vinda desta pessoa, pode ser aplicada. Quem não foi anunciado não edita. */
  accepts(from: string, type: string) {
    return !EDIT_ONLY.has(type) || this.editors.has(from);
  }
}

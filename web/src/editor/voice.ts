// Voice call and screen sharing between the people in a scene: a WebRTC mesh, with
// the collaboration socket as signalling channel. Media flows peer to peer; the
// server only relays the handshake.

import type { Collab } from "./collab";

export interface CallPeer {
  muted: boolean;
  /** Present while that person shares their screen. */
  screen: MediaStream | null;
  /** A media connection with that person is open: they receive our microphone and screen. */
  connected: boolean;
}

/** Someone in the scene, as the server announced them. `call` is the server's word on who takes part in calls. */
export interface RoomPeer {
  id: string;
  call?: boolean;
}

/** What the call takes from the browser; a test hands in its own. */
export interface CallDeps {
  pc: (config: RTCConfiguration) => RTCPeerConnection;
  audio: () => HTMLAudioElement;
  media: () => MediaDevices;
}

const browserDeps: CallDeps = {
  pc: (config) => new RTCPeerConnection(config),
  audio: () => new Audio(),
  media: () => navigator.mediaDevices,
};

export interface CallState {
  inCall: boolean;
  /** Quando entramos na chamada (ms); null fora dela. */
  since: number | null;
  muted: boolean;
  sharing: boolean;
  peers: Map<string, CallPeer>;
  error: string;
}

interface Link {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  audio: HTMLAudioElement;
  /** Signalling for one peer is handled strictly in arrival order. */
  queue: Promise<void>;
}

type Signal =
  | { t: "call"; on: boolean; muted?: boolean }
  | { t: "rtc"; desc?: RTCSessionDescriptionInit; cand?: RTCIceCandidateInit };

export class Call {
  private mic: MediaStream | null = null;
  private screen: MediaStream | null = null;
  private links = new Map<string, Link>();
  /** Who the server says takes part in calls. Nobody else is listened to, or spoken to, about a call. */
  private callable = new Set<string>();
  private collab: () => Collab | null;
  private iceServers: RTCIceServer[];
  private onChange: (s: CallState) => void;
  private enabled: boolean;
  private deps: CallDeps;
  state: CallState = { inCall: false, since: null, muted: false, sharing: false, peers: new Map(), error: "" };

  /** `enabled` is the server's word on whether this person takes part in calls (`access.canCall`). */
  constructor(
    collab: () => Collab | null,
    iceServers: RTCIceServer[],
    onChange: (s: CallState) => void,
    opts: { enabled: boolean; deps?: Partial<CallDeps> } = { enabled: true },
  ) {
    this.collab = collab;
    this.iceServers = iceServers;
    this.onChange = onChange;
    this.enabled = opts.enabled;
    this.deps = { ...browserDeps, ...opts.deps };
  }

  private emit(patch: Partial<CallState> = {}) {
    this.state = { ...this.state, ...patch, peers: new Map(this.state.peers) };
    this.onChange(this.state);
  }

  private announce(to?: string) {
    if (to !== undefined && !this.callable.has(to)) return;
    this.collab()?.send({ t: "call", to, on: this.state.inCall, muted: this.state.muted });
  }

  async join() {
    if (!this.enabled || this.state.inCall) return;
    try {
      this.mic = await this.deps.media().getUserMedia({ audio: true });
    } catch {
      this.emit({ error: "Não foi possível acessar o microfone. Verifique a permissão do navegador." });
      return;
    }
    this.emit({ inCall: true, since: Date.now(), muted: false, error: "" });
    this.announce();
    // People already in the call answer the announcement by connecting to us.
  }

  leave() {
    if (!this.state.inCall) return;
    for (const id of [...this.links.keys()]) this.drop(id);
    this.mic?.getTracks().forEach((t) => t.stop());
    this.screen?.getTracks().forEach((t) => t.stop());
    this.mic = this.screen = null;
    // The others are still talking: keep showing who is in the call.
    for (const [id, peer] of this.state.peers) this.state.peers.set(id, { ...peer, screen: null, connected: false });
    this.emit({ inCall: false, since: null, sharing: false, muted: false });
    this.announce();
  }

  toggleMute() {
    if (!this.mic) return;
    const muted = !this.state.muted;
    this.mic.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.emit({ muted });
    this.announce();
  }

  async toggleScreen() {
    if (!this.state.inCall) return;
    if (this.screen) {
      this.stopScreen();
      return;
    }
    try {
      this.screen = await this.deps.media().getDisplayMedia({ video: true });
    } catch {
      return; // the picker was dismissed
    }
    const track = this.screen.getVideoTracks()[0];
    track.onended = () => this.stopScreen();
    for (const link of this.links.values()) link.pc.addTrack(track, this.screen);
    this.emit({ sharing: true });
  }

  private stopScreen() {
    if (!this.screen) return;
    const track = this.screen.getVideoTracks()[0];
    for (const link of this.links.values()) {
      const sender = link.pc.getSenders().find((s) => s.track === track);
      if (sender) link.pc.removeTrack(sender);
    }
    track.stop();
    this.screen = null;
    this.emit({ sharing: false });
  }

  /** The server said who is in the scene (on connecting, and again on every reconnect, with new ids). */
  setRoom(peers: readonly RoomPeer[]) {
    this.callable = new Set(peers.filter((p) => p.call === true).map((p) => p.id));
    for (const id of new Set([...this.links.keys(), ...this.state.peers.keys()])) {
      if (!this.callable.has(id)) this.forget(id);
    }
    this.emit();
    if (this.state.inCall) this.announce();
  }

  /** A person entered the scene: tell them whether we are in the call. */
  peerJoined(peer: RoomPeer) {
    if (peer.call !== true) return;
    this.callable.add(peer.id);
    if (this.state.inCall) this.announce(peer.id);
  }

  peerLeft(id: string) {
    this.callable.delete(id);
    if (this.forget(id)) this.emit();
  }

  private forget(id: string): boolean {
    this.drop(id);
    return this.state.peers.delete(id);
  }

  async handle(from: string, msg: Signal) {
    // Only the people the server marked take part in a call, and only when we do too.
    if (!this.enabled || !this.callable.has(from) || typeof msg !== "object" || msg === null) return;
    if (msg.t === "call") {
      if (msg.on !== true) {
        if (this.forget(from)) this.emit();
        return;
      }
      const known = this.state.peers.get(from);
      this.state.peers.set(from, { muted: msg.muted === true, screen: known?.screen ?? null, connected: this.links.has(from) });
      this.emit();
      // Both sides learn about each other; the lower id opens the connection, so two
      // offers rarely cross. The other side answers when the offer arrives.
      if (this.state.inCall && !this.links.has(from) && (this.collab()?.selfId ?? "") < from) {
        this.link(from);
      }
      // They may have announced before we joined: make sure they know about us.
      if (this.state.inCall && !known) this.announce(from);
      return;
    }
    if (msg.t !== "rtc") return;
    // A handshake only counts from someone who said they are in the call. From anyone else
    // it is ignored: no connection is made, and neither microphone nor screen is attached.
    if (!this.state.inCall || !this.state.peers.has(from)) return;
    const link = this.links.get(from) ?? this.link(from);
    // A candidate must never overtake the description it belongs to.
    link.queue = link.queue.then(() => this.signal(from, link, msg)).catch((e) => console.warn("call signalling failed", e));
  }

  private async signal(from: string, link: Link, msg: Extract<Signal, { t: "rtc" }>) {
    const { pc } = link;
    if (pc.signalingState === "closed") return;
    if (msg.desc) {
      // Perfect negotiation: on a collision the polite side yields its own offer.
      const polite = (this.collab()?.selfId ?? "") < from;
      const collision = msg.desc.type === "offer" && (link.makingOffer || pc.signalingState !== "stable");
      link.ignoreOffer = !polite && collision;
      if (link.ignoreOffer) return;
      await pc.setRemoteDescription(msg.desc);
      if (msg.desc.type === "offer") {
        await pc.setLocalDescription();
        this.collab()?.send({ t: "rtc", to: from, desc: pc.localDescription });
      }
    } else if (msg.cand) {
      try {
        await pc.addIceCandidate(msg.cand);
      } catch (e) {
        if (!link.ignoreOffer) throw e;
      }
    }
  }

  private link(id: string): Link {
    const pc = this.deps.pc({ iceServers: this.iceServers });
    const audio = this.deps.audio();
    audio.autoplay = true;
    const link: Link = { pc, makingOffer: false, ignoreOffer: false, audio, queue: Promise.resolve() };
    this.links.set(id, link);
    this.connected(id, true);

    pc.onnegotiationneeded = async () => {
      try {
        link.makingOffer = true;
        await pc.setLocalDescription();
        this.collab()?.send({ t: "rtc", to: id, desc: pc.localDescription });
      } catch (e) {
        console.warn("call offer failed", e);
      } finally {
        link.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.collab()?.send({ t: "rtc", to: id, cand: candidate.toJSON() });
    };
    pc.ontrack = ({ track, streams }) => {
      if (track.kind === "audio") {
        audio.srcObject = streams[0] ?? new MediaStream([track]);
        void audio.play().catch(() => undefined);
        return;
      }
      const stream = streams[0] ?? new MediaStream([track]);
      const setScreen = (screen: MediaStream | null) => {
        const p = this.state.peers.get(id);
        if (p) {
          this.state.peers.set(id, { ...p, screen });
          this.emit();
        }
      };
      setScreen(stream);
      stream.onremovetrack = () => setScreen(null);
      track.onended = () => setScreen(null);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") pc.restartIce();
    };

    for (const track of this.mic?.getTracks() ?? []) pc.addTrack(track, this.mic!);
    for (const track of this.screen?.getTracks() ?? []) pc.addTrack(track, this.screen!);
    return link;
  }

  private drop(id: string) {
    const link = this.links.get(id);
    if (!link) return;
    link.pc.close();
    link.audio.srcObject = null;
    this.links.delete(id);
    this.connected(id, false);
  }

  /** Records, for the bar of the call, whether a media connection with that person is open. */
  private connected(id: string, connected: boolean) {
    const p = this.state.peers.get(id);
    if (!p || p.connected === connected) return;
    this.state.peers.set(id, { ...p, connected, screen: connected ? p.screen : null });
    this.emit();
  }

  dispose() {
    this.leave();
  }
}

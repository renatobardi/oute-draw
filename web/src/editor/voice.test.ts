import assert from "node:assert/strict";
import { test } from "node:test";

import { Call, type CallDeps, type CallState } from "./voice.ts";

/** Uma conexão de mídia de mentira: guarda o que foi anexado e o que recebeu. */
class FakePC {
  tracks: unknown[] = [];
  remote: unknown[] = [];
  candidates: unknown[] = [];
  closed = false;
  signalingState = "stable";
  connectionState = "new";
  localDescription = { type: "answer", sdp: "resposta" };
  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: unknown = null;
  ontrack: unknown = null;
  onconnectionstatechange: unknown = null;
  addTrack(track: unknown) {
    this.tracks.push(track);
  }
  getSenders() {
    return [];
  }
  removeTrack() {}
  restartIce() {}
  async setRemoteDescription(d: unknown) {
    this.remote.push(d);
  }
  async setLocalDescription() {}
  async addIceCandidate(c: unknown) {
    this.candidates.push(c);
  }
  close() {
    this.closed = true;
    this.signalingState = "closed";
  }
}

const MIC = { kind: "audio", enabled: true, stop() {} };

function room(selfId: string, enabled = true) {
  const made: FakePC[] = [];
  const sent: { t: string; to?: string; [k: string]: unknown }[] = [];
  const states: CallState[] = [];
  const deps: CallDeps = {
    pc: () => {
      const pc = new FakePC();
      made.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
    audio: () => ({ autoplay: false, srcObject: null, play: async () => undefined }) as unknown as HTMLAudioElement,
    media: () => ({ getUserMedia: async () => ({ getTracks: () => [MIC], getAudioTracks: () => [MIC], getVideoTracks: () => [] }) }) as unknown as MediaDevices,
  };
  const collab = { selfId, send: (m: (typeof sent)[number]) => sent.push(m) };
  const call = new Call(() => collab as never, [], (s) => states.push(s), { enabled, deps });
  return { call, made, sent, states };
}

const OFFER = { t: "rtc", desc: { type: "offer", sdp: "v=0" } } as const;
const CANDIDATE = { t: "rtc", cand: { candidate: "candidate:1 1 udp 1 192.0.2.1 9 typ host" } } as const;
/** A fila de sinalização é assíncrona: espera ela esvaziar. */
const settle = () => new Promise((r) => setTimeout(r, 5));

test("sinalização de quem não anunciou a entrada é ignorada e não abre conexão", async () => {
  const { call, made, sent } = room("m");
  call.setRoom([
    { id: "z-membro", call: true },
    { id: "z-calado", call: true },
  ]);
  await call.join();
  assert.equal(call.state.inCall, true);
  sent.length = 0;

  // "z-calado" é membro, está no desenho, mas nunca disse que entrou na chamada.
  await call.handle("z-calado", OFFER);
  await call.handle("z-calado", CANDIDATE);
  await settle();
  assert.equal(made.length, 0, "abriu conexão de mídia com quem não está na chamada");
  assert.deepEqual(sent, [], "respondeu a quem não está na chamada");
  assert.equal(call.state.peers.size, 0);

  // Depois de anunciar, a mesma oferta é aceita, e só então o microfone é anexado.
  await call.handle("z-calado", { t: "call", on: true });
  await call.handle("z-calado", OFFER);
  await settle();
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].tracks, [MIC]);
  assert.equal(call.state.peers.get("z-calado")?.connected, true);
});

test("convidado (quem o servidor não marcou) não entra na chamada nem com anúncio", async () => {
  const { call, made, sent } = room("m");
  call.setRoom([
    { id: "a-convidado", call: false },
    { id: "b-sem-marca" },
    { id: "z-membro", call: true },
  ]);
  call.peerJoined({ id: "c-chegou-depois", call: false });
  await call.join();
  sent.length = 0;

  for (const from of ["a-convidado", "b-sem-marca", "c-chegou-depois", "nunca-anunciado-pelo-servidor"]) {
    await call.handle(from, { t: "call", on: true, muted: false });
    await call.handle(from, OFFER);
    await call.handle(from, CANDIDATE);
  }
  await settle();
  assert.equal(made.length, 0, "abriu conexão de mídia com convidado");
  assert.deepEqual(sent, [], "mandou sinalização a convidado");
  assert.equal(call.state.peers.size, 0, "o convidado apareceu na chamada");

  // Quem sai do desenho e volta com outro id não herda a marca de ninguém.
  call.peerLeft("z-membro");
  await call.handle("z-membro", { t: "call", on: true });
  assert.equal(call.state.peers.size, 0);
});

test("entrada hostil na sinalização não abre conexão nem derruba a chamada", async () => {
  const { call, made } = room("m");
  call.setRoom([{ id: "z", call: true }]);
  await call.join();
  const hostile: unknown[] = [null, undefined, 7, "rtc", [], {}, { t: "rtc" }, { t: "call" }, { t: "call", on: "true" }, { t: "call", on: 1 }, { t: "__proto__" }, { t: "rtc", desc: "x".repeat(100_000) }];
  for (const m of hostile) await call.handle("z", m as never);
  await settle();
  assert.equal(made.length, 0);
  assert.equal(call.state.peers.size, 0, "um anúncio malformado contou como entrada");
  assert.equal(call.state.inCall, true);
});

test("quem não está na chamada não abre conexão, mesmo com anúncio e oferta de um membro", async () => {
  const { call, made, sent } = room("m");
  call.setRoom([{ id: "z", call: true }]);
  await call.handle("z", { t: "call", on: true });
  await call.handle("z", OFFER);
  await settle();
  assert.equal(made.length, 0);
  assert.deepEqual(sent, []);
  // Mostra que a pessoa está em chamada, sem conexão.
  assert.equal(call.state.peers.get("z")?.connected, false);
});

test("quem o servidor diz que não participa (convidado) não entra na chamada", async () => {
  const { call, made, sent, states } = room("g", false);
  call.setRoom([{ id: "z", call: true }]);
  await call.join();
  assert.equal(call.state.inCall, false);
  await call.handle("z", { t: "call", on: true });
  await call.handle("z", OFFER);
  await settle();
  assert.equal(made.length, 0);
  assert.deepEqual(sent, []);
  assert.equal(states.at(-1)?.peers.size ?? 0, 0);
});

test("entre dois membros na chamada: o de id menor abre a conexão e a barra mostra com quem", async () => {
  const { call, made, sent } = room("a");
  call.setRoom([{ id: "b", call: true }]);
  await call.join();
  assert.deepEqual(sent, [{ t: "call", to: undefined, on: true, muted: false }]);
  await call.handle("b", { t: "call", on: true, muted: true });
  assert.equal(made.length, 1);
  assert.deepEqual([...call.state.peers.entries()], [["b", { muted: true, screen: null, connected: true }]]);
  // Avisou "b" de que também está na chamada.
  assert.deepEqual(sent.at(-1), { t: "call", to: "b", on: true, muted: false });

  // "b" sai: a conexão fecha e some da barra.
  await call.handle("b", { t: "call", on: false });
  assert.equal(made[0].closed, true);
  assert.equal(call.state.peers.size, 0);
});

test("ao reconectar, quem não está mais na sala perde a conexão e a entrada é anunciada de novo", async () => {
  const { call, made, sent } = room("a");
  call.setRoom([{ id: "b", call: true }]);
  await call.join();
  await call.handle("b", { t: "call", on: true });
  assert.equal(made.length, 1);
  sent.length = 0;
  call.setRoom([{ id: "b2", call: true }]);
  assert.equal(made[0].closed, true);
  assert.equal(call.state.peers.size, 0);
  assert.deepEqual(sent, [{ t: "call", to: undefined, on: true, muted: false }]);
  // O id antigo não vale mais.
  await call.handle("b", OFFER);
  await settle();
  assert.equal(made.length, 1);
});

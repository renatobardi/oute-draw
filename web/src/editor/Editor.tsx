import {
  ArrowLeft,
  Code,
  Frame,
  History as HistoryIcon,
  Moon,
  Phone,
  X,
  Presentation as PresentationIcon,
  Sun,
  MessageSquare,
  MessagesSquare,
  Network,
  TriangleAlert,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ApiError, api, sceneApi as makeSceneApi, type Comment, type Door, type Me, type SceneResponse, type TeamStyleEntry } from "../api";
import { EngineCanvas, commandKey, formatHint, IS_MAC, readSceneFile, type CanvasEngine, type ShortcutCommand, type EngineAppState, type EngineElement, type EngineFiles, type EngineTool } from "../engine";
import { hasCodeNode } from "../engine/flow";
import { freeSlot, iconNode } from "../dsl/iconNode";
import { citedText, citeSelection } from "../dsl/cite";
import { PIECE_SIZE, pieceNode } from "../dsl/pieceNode";
import { applyTeamStyle, aspectsOf, codeFromScene, hasUnappliedEdit, parseCode, setTeamStyleSource, styleFromScene, withStyle, type CodeDraft, type StyleChange, type View as DiagramView } from "../dsl";
import { claimPending, sceneStamp, settlePending } from "../dsl/pending";
import type { FigureRequest } from "../document/DocumentPane";
import { figureFor } from "../document/figures";
import { useDocument } from "../document/useDocument";
import { useMotion } from "../motion/useMotion";
import { backTarget, type BackScene } from "../backTarget";
import { navigate, pagePath } from "../nav";
import { Button, Icon, Sakura } from "../ui/components";
import { cn } from "../ui/cn";
import { guardOutside } from "../ui/keys";
import { getPreferredTheme, setTheme as applyTheme } from "../ui/theme";
import { pageTitle } from "../ui/title";
import { RoomAccess } from "./access";
import { AiDialog } from "./AiDialog";
import { StartCard } from "./StartCard";
import { isBlank, showStartCard } from "./startVisibility";
import { CallBar } from "./CallBar";
import { CodePanel } from "./CodePanel";
import { drawKeepingHand } from "../dsl/keepHand";
import { ChatMarks } from "./ChatMarks";
import { ChatPanel } from "./ChatPanel";
import { useConversation } from "./useConversation";
import { pickAppState } from "./appState";
import { DiagramStylePanel } from "./DiagramStylePanel";
import { ExportDialog } from "./ExportDialog";
import { Collab, type Peer, type ServerEvent } from "./collab";
import { Action, Screen } from "./controls";
import { reviewFailureText, reviewSummary } from "./review";
import { CommentLayer, CommentsPanel, threadsOf, type Viewport } from "./Comments";
import type { Member } from "./mentions";
import { ContextMenu, type ContextItem } from "./ContextMenu";
import { copyImage as copyImageTo } from "./copyImage";
import { rasterPng, renderArea } from "./renderArea";
import { gridStyle } from "./grid";
import { GuestHeader } from "./GuestHeader";
import { GuestToolbar, HelpButton, HelpDialog, IconButton, MainMenu, Toast, Toolbar, ZoomDock, useEscape, type MenuItem } from "./Chrome";
import { Dialog } from "../ui/components";
import { HistoryPanel } from "./History";
import { PresentBar, SlidesPanel, slideName, slidesOf } from "./Presentation";
import { PanelBody } from "./panel";
import { editsDrawing } from "./panelKeys";
import { presentKey } from "./presentKeys";
import { useSheetArm } from "./sheetArm";
import { LibraryPanel, SearchPanel, type LibItem } from "./Panels";
import { LinkDialog } from "./LinkDialog";
import { ExportDialog as FormatDialog, OTHER_FORMATS } from "../pages/workspace/dialogs";
import { LinkPreview } from "./LinkPreview";
import { LiveMapPanel } from "./LiveMap";
import { readMap } from "./livemap";
import { linkOpener, openInNewTab } from "./link";
import { ensureTeamPngs, loadIconPacks } from "./iconPacks";
import { afterIcons, startLoad } from "./load";
import { restyleForEditor, teamIconsOf } from "./teamPngs";
import { Properties } from "./Properties";
import { ShareDialog } from "./ShareDialog";
import { PAPER, type Theme } from "./style";
import { measureFitRoom } from "./fitRoom";
import { SceneSync, type SaveState } from "./sync";
import { ViewTabs, type View } from "./ViewTabs";
import { aiWorks } from "../workspace";
import { Call, type CallState } from "./voice";
import { CallNotice, callNoticeSeen } from "./CallNotice";
import { GUEST_AVATAR, peerLabel } from "./labels";
import { pointerSelection } from "./pointer";

// O editor de texto é um pedaço à parte: só baixa quem abre o documento.
const DocumentPane = lazy(() => import("../document/DocumentPane"));

interface Props {
  door: Door;
  /** The signed-in member, or null when the scene was opened through a share link. */
  me: Me | null;
  /** Start in presentation mode (share links with ?present=1). */
  present?: boolean;
  /** Bare canvas for iframes (share links with ?embed=1). */
  embed?: boolean;
  /** Link compartilhado: o servidor recusou abrir (401: senha; 404: o link não vale mais). */
  onRefused?: (status: 401 | 404) => void;
  /** A conexão ao vivo de um membro caiu: quem abriu o desenho confere se a pessoa ainda está no workspace. */
  onOffline?: () => void;
}

type Panel = "comments" | "history" | "slides" | "library" | "search" | "code" | "map" | "chat" | null;

const PANEL_TITLES: Record<Exclude<Panel, null>, string> = {
  comments: "Comentários",
  history: "Histórico de versões",
  slides: "Apresentação",
  library: "Biblioteca",
  search: "Buscar",
  code: "Código do diagrama",
  map: "Mapa vivo",
  chat: "Conversar com o Draw",
};

const saveLabel: Record<SaveState, string> = {
  saved: "Salvo",
  dirty: "Alterações não salvas",
  saving: "Salvando…",
  error: "Falha ao salvar. Tentando de novo…",
};

/** O pior estado entre o canvas e o documento: é ele que o cabeçalho mostra. */
const worstSave = (a: SaveState, b: SaveState): SaveState => (["error", "saving", "dirty", "saved"] as const).find((s) => s === a || s === b)!;

const sameViewport = (a: Viewport, b: Viewport) =>
  a.scrollX === b.scrollX &&
  a.scrollY === b.scrollY &&
  a.zoom.value === b.zoom.value &&
  a.offsetLeft === b.offsetLeft &&
  a.offsetTop === b.offsetTop;

const download = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const safeName = (title: string) => title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "desenho";

export const Editor = ({ door, me, present, embed, onRefused, onOffline }: Props) => {
  const sceneApi = useMemo(() => makeSceneApi(door), [door]);
  const [loaded, setLoaded] = useState<SceneResponse | null>(null);
  // Onde o desenho está agora (coleção, lixeira): decide para onde "Voltar aos desenhos" leva (#499).
  const [place, setPlace] = useState<BackScene | null>(null);
  const [library, setLibrary] = useState<LibItem[]>([]);
  const [fatal, setFatal] = useState("");
  const [engine, setEngine] = useState<CanvasEngine | null>(null);

  const [title, setTitle] = useState("");
  const [slideOrder, setSlideOrder] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [online, setOnline] = useState(false);
  const wasOnline = useRef(false);
  useEffect(() => {
    if (online) wasOnline.current = true;
    else if (wasOnline.current) {
      wasOnline.current = false;
      onOffline?.();
    }
  }, [online, onOffline]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  // Canvas sem nenhum elemento: é quando o cartão "Comece seu desenho" aparece (#211).
  const [blank, setBlank] = useState(false);
  const [startClosed, setStartClosed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const closeExport = useCallback(() => setExportOpen(false), []);
  const [clearOpen, setClearOpen] = useState(false);
  const closeClear = useCallback(() => setClearOpen(false), []);
  useEscape(clearOpen, closeClear);
  const fileRef = useRef<HTMLInputElement>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  // Quem se pode mencionar nos comentários; só quem é do workspace vê a lista (#150).
  const [members, setMembers] = useState<Member[]>([]);
  const [placing, setPlacing] = useState(false);
  const [openThread, setOpenThread] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 });
  const [selected, setSelected] = useState<EngineElement[]>([]);
  const [tool, setTool] = useState<EngineTool>("selection");
  const [toolLocked, setToolLocked] = useState(false);
  // A barra aparece antes de o canvas carregar, e ao carregar a cena a biblioteca volta para a seleção: a
  // ferramenta escolhida nesse meio-tempo é posta depois da primeira mudança, que só vem com a cena pronta.
  const wantedTool = useRef<EngineTool | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [frameKey, setFrameKey] = useState("");
  const [codeKey, setCodeKey] = useState("");
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  // Elemento cujo link está sendo editado.
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [formatsOpen, setFormatsOpen] = useState(false);
  // Link tocado, à espera de a pessoa ver o endereço e decidir.
  const [linkPreview, setLinkPreview] = useState<string | null>(null);
  const closeLinkPreview = useCallback(() => setLinkPreview(null), []);
  // Marcas e ícones do time chegam depois do desenho: código, biblioteca e estilo esperam por eles.
  const icons = useRef<Promise<void>>(Promise.resolve());
  const [iconsReady, setIconsReady] = useState(false);
  // Trocas de estilo à espera do pacote de marcas: o painel avisa enquanto houver alguma.
  const [styleWaiting, setStyleWaiting] = useState(0);
  // Os estilos do time e o que este desenho escolheu (vazio: segue o padrão do workspace).
  const [teamStyles, setTeamStyles] = useState<TeamStyleEntry[]>([]);
  const [styleId, setStyleId] = useState<string | null>(null);
  const closeCtx = useCallback(() => setCtx(null), []);
  const [pasted, setPasted] = useState<string>();
  const codeKeyRef = useRef("");
  // O que o painel de código tinha quando foi fechado: a edição não aplicada não se perde.
  const codeDraft = useRef<CodeDraft | undefined>(undefined);
  const keepDraft = useCallback((draft: CodeDraft) => {
    codeDraft.current = draft;
  }, []);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [laser, setLaser] = useState(false);
  const laserDot = useRef<HTMLSpanElement>(null);
  const [theme, setThemeState] = useState<Theme>(getPreferredTheme);
  const [toast, setToast] = useState("");
  const [call, setCall] = useState<CallState>({ inCall: false, since: null, muted: false, sharing: false, peers: new Map(), error: "" });
  const [callNotice, setCallNotice] = useState(false);

  const syncRef = useRef<SceneSync | null>(null);
  const collabRef = useRef<Collab | null>(null);
  const callRef = useRef<Call | null>(null);
  const collaborators = useRef(new Map<string, { id: string; name: string; pointer?: { x: number; y: number; tool: "pointer" | "laser" }; button?: "up" | "down"; selectedElementIds?: Record<string, true>; isInCall?: boolean; isMuted?: boolean }>());
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef(viewport);
  const frameKeyRef = useRef("");
  const selectedKeyRef = useRef("");
  const selectionKey = selected.map((e) => e.id).join(",");
  const sheetArmed = useSheetArm(selectionKey, hasCodeNode(selected));
  const lastPointer = useRef(0);
  const libraryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const access = loaded?.access;
  const canEdit = !!access?.canEdit;
  const ai = aiWorks(me);
  useEffect(() => {
    if (!engine || !sceneReady || !wantedTool.current) return;
    engine.setTool(wantedTool.current);
    wantedTool.current = null;
  }, [engine, sceneReady]);
  const isMember = door.memberSceneId !== null;
  /** Os três "Voltar aos desenhos" usam esta: a tela de onde o desenho foi aberto, ou a coleção dele. */
  const backToList = () => navigate(pagePath(backTarget(history.state, place)));
  // Workspace suspenso: o servidor recusa toda escrita e a conexão ao vivo. Quem abre o desenho o remonta quando isso muda.
  const suspended = !!me?.workspace && me.workspace.status !== "active";
  // O servidor já diz "só leitura" a quem editava, e esta tela ainda não sabe por quê: a conta é conferida de novo.
  const downgraded = !!loaded && !loaded.access.canEdit && !loaded.scene.deletedAt && !!me?.workspace && me.user.role !== "viewer";
  useEffect(() => {
    if (downgraded) onOffline?.();
  }, [downgraded, onOffline]);
  const sceneId = door.memberSceneId;

  const notice = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 6000);
  }, []);
  const noticeRef = useRef(notice);
  noticeRef.current = notice;

  // ------------------------------------------------------------ document

  const [view, setView] = useState<View>("canvas");
  const [docOpen, setDocOpen] = useState(false);
  const [figureRequest, setFigureRequest] = useState<FigureRequest | null>(null);
  const figureInserted = useCallback(() => setFigureRequest(null), []);
  const canvasBox = useRef<HTMLDivElement>(null);
  const sceneListeners = useRef(new Set<() => void>());
  const onSceneChange = useCallback((listener: () => void) => {
    sceneListeners.current.add(listener);
    return () => void sceneListeners.current.delete(listener);
  }, []);
  // Antes do efeito da colaboração: ao sair, o documento se despede com o socket ainda aberto.
  const doc = useDocument({ open: docOpen && !!loaded, sceneApi, canEdit, collab: collabRef, onNotice: notice });
  const docRef = doc.ref;

  const showView = useCallback((next: View) => {
    if (next === "document") {
      setDocOpen(true);
      setPanel(null);
      setPlacing(false);
      setOpenThread(null);
      setCtx(null);
    }
    setView(next);
  }, []);

  // O canvas continua montado atrás do documento, para as figuras, mas sem foco, teclado nem colagem.
  useEffect(() => {
    const box = canvasBox.current;
    if (view !== "document" || !box) return;
    box.inert = true;
    (document.activeElement as HTMLElement | null)?.blur();
    const release = guardOutside(window, { contains: (n) => n !== document.body && !box.contains(n) });
    return () => {
      release();
      box.inert = false;
    };
  }, [view]);

  // ------------------------------------------------------------ load

  useEffect(() => {
    let live = true;
    const loading = startLoad({ scene: () => sceneApi.load(), library: api.library, icons: loadIconPacks }, isMember);
    icons.current = loading.icons;
    void loading.icons.then(() => live && setIconsReady(true));
    loading.ready
      .then(([res, lib]) => {
        if (!live) return;
        setLibrary(lib as LibItem[]);
        setTitle(res.scene.title);
        setSlideOrder(res.scene.slideOrder ?? []);
        setPlace({ collectionId: res.scene.collectionId, deletedAt: res.scene.deletedAt });
        setLoaded(res);
      })
      .catch((e) => {
        if (!live) return;
        const status = e instanceof ApiError ? e.status : 0;
        if (onRefused && (status === 401 || status === 404)) return onRefused(status);
        setFatal(e instanceof ApiError ? e.message : "Não foi possível abrir o desenho.");
      });
    return () => {
      live = false;
    };
  }, [sceneApi, isMember, onRefused]);

  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);

  const initialData = useMemo(() => {
    if (!loaded) return null;
    return {
      elements: loaded.scene.elements as unknown[],
      // The paper is always the light one; the canvas darkens it in the dark theme.
      appState: { ...pickAppState(loaded.scene.appState), viewBackgroundColor: PAPER },
      libraryItems: library,
    };
    // The canvas reads its scene once; later changes arrive through the engine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, library]);

  useEffect(() => {
    if (!isMember || !access?.canComment) return;
    api.users().then(setMembers).catch(() => undefined);
  }, [isMember, access?.canComment]);

  const loadComments = useCallback(() => {
    sceneApi
      .comments()
      .then(setComments)
      .catch(() => undefined);
  }, [sceneApi]);

  // Revisar (#27): a IA aplica as regras do Draw e os achados voltam como comentários nos nós.
  const review = useCallback(() => {
    if (!sceneId) return;
    setReviewing(true);
    notice("Revisando o desenho…");
    api
      .reviewScene(sceneId)
      .then((r) => {
        notice(reviewSummary(r));
        loadComments();
        if (r.created.length > 0) setPanel("comments");
      })
      .catch((e: unknown) => {
        const kind = engine ? styleFromScene(engine.elements())?.kind : undefined;
        notice(reviewFailureText(e instanceof ApiError ? e.status : 0, kind === "swimlane", kind === "table", kind === "grid"));
      })
      .finally(() => setReviewing(false));
  }, [sceneId, notice, loadComments, engine]);

  // ------------------------------------------------------------ sync + collaboration

  useEffect(() => {
    if (!engine || !loaded) return;
    const sync = new SceneSync(
      engine,
      sceneApi,
      loaded.access.canEdit,
      () => collabRef.current,
      setSaveState,
      (m) => noticeRef.current(m),
    );
    syncRef.current = sync;
    sync.seed(engine.elements(), loaded.scene.appState, loaded.scene.fileIds);
    loadComments();

    const onCall = (s: CallState) => {
      setCall(s);
      for (const [id, c] of collaborators.current) {
        const p = s.peers.get(id);
        collaborators.current.set(id, { ...c, isInCall: !!p, isMuted: !!p?.muted });
      }
      engine.setCollaborators([...collaborators.current.values()]);
    };
    // Só entra em chamada quem o servidor diz que entra (hoje, quem tem conta).
    const voice = new Call(() => collabRef.current, loaded.iceServers ?? [], onCall, { enabled: loaded.access.canCall === true });
    callRef.current = voice;

    const refreshMeta = () =>
      sync
        .resync()
        .then((scene) => {
          setTitle(scene.title);
          setSlideOrder(scene.slideOrder ?? []);
          setPlace({ collectionId: scene.collectionId, deletedAt: scene.deletedAt });
        })
        .catch(() => undefined);

    const room = new RoomAccess();
    let greeted = false;
    const onEvent = (e: ServerEvent) => {
      switch (e.t) {
        case "hello": {
          room.hello(e.peers);
          docRef.current?.start();
          collaborators.current = new Map(e.peers.map((p) => [p.id, { id: p.id, name: peerLabel(p) }]));
          setPeers(e.peers);
          voice.setRoom(e.peers);
          // After a reconnect, whatever happened meanwhile is in the stored scene.
          if (greeted) {
            void refreshMeta();
            loadComments();
          }
          greeted = true;
          break;
        }
        case "join":
          room.join(e.peer);
          collaborators.current.set(e.peer.id, { id: e.peer.id, name: peerLabel(e.peer) });
          setPeers((ps) => [...ps.filter((p) => p.id !== e.peer.id), e.peer]);
          sync.relayAll();
          voice.peerJoined(e.peer);
          break;
        case "leave":
          room.leave(e.id);
          collaborators.current.delete(e.id);
          setPeers((ps) => ps.filter((p) => p.id !== e.id));
          voice.peerLeft(e.id);
          docRef.current?.peerLeft(e.id);
          break;
        case "relay": {
          const m = e.m;
          if (!room.accepts(e.from, m.t)) return;
          if (m.t === "doc" || m.t === "doc-sync" || m.t === "doc-cursor") {
            docRef.current?.handle(e.from, m);
            return;
          }
          if (m.t === "update" && Array.isArray(m.elements)) {
            sync.applyRemote(m.elements);
            return;
          }
          if (m.t === "pointer") {
            const known = collaborators.current.get(e.from);
            if (!known) return;
            collaborators.current.set(e.from, {
              ...known,
              pointer: m.pointer as NonNullable<ReturnType<typeof collaborators.current.get>>["pointer"],
              button: m.button as "up" | "down" | undefined,
              selectedElementIds: m.selectedElementIds as Record<string, true> | undefined,
            });
            break;
          }
          if (m.t === "call" || m.t === "rtc") {
            void voice.handle(e.from, m as Parameters<Call["handle"]>[1]);
          }
          return;
        }
        case "comments":
          loadComments();
          return;
        case "document":
          void docRef.current?.storedChanged();
          return;
        case "reload":
        case "meta":
          void refreshMeta();
          return;
      }
      engine.setCollaborators([...collaborators.current.values()]);
    };
    const collab = new Collab(sceneApi, onEvent, setOnline, !suspended);
    collabRef.current = collab;

    const onUnload = () => void sync.flush({ keepalive: true });
    window.addEventListener("pagehide", onUnload);
    const onBefore = (e: BeforeUnloadEvent) => sync.leaving() && e.preventDefault();
    window.addEventListener("beforeunload", onBefore);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onBefore);
      voice.dispose();
      collab.close();
      collabRef.current = null;
      callRef.current = null;
      // Leaving the scene: save what is pending, with a fresh preview for the dashboard.
      void sync.flush({ forceThumbnail: loaded.access.canEdit }).finally(() => sync.dispose());
      syncRef.current = null;
    };
  }, [engine, loaded, sceneApi, loadComments, docRef, suspended]);

  const onChange = useCallback((elements: readonly EngineElement[], appState: EngineAppState, files: EngineFiles) => {
    syncRef.current?.onChange(elements, appState, files);
    setSceneReady(true);
    setBlank(isBlank(elements));
    for (const listener of sceneListeners.current) listener();

    const v = appState;
    if (!sameViewport(viewportRef.current, v)) {
      viewportRef.current = { scrollX: v.scrollX, scrollY: v.scrollY, zoom: v.zoom, offsetLeft: v.offsetLeft, offsetTop: v.offsetTop };
      setViewport(viewportRef.current);
    }
    setTool(wantedTool.current ?? v.activeTool.type);
    setToolLocked(v.activeTool.locked);

    // The properties panel follows the selection and every change to what is selected.
    const picked = elements.filter((e) => !e.isDeleted && v.selectedElementIds[e.id]);
    // O texto preso entra na chave: fonte e alinhamento mudam nele, não na forma selecionada.
    const bound = elements.filter((e) => !e.isDeleted && v.selectedElementIds[e.containerId as string]);
    const key = [...picked, ...bound].map((e) => `${e.id}:${e.version}`).join(",");
    if (key !== selectedKeyRef.current) {
      selectedKeyRef.current = key;
      setSelected(picked);
    }

    // Slides depend on frames only: track them with a cheap key instead of state per change.
    let fk = "";
    for (const el of elements) {
      if (el.type === "frame" && !el.isDeleted) fk += `${el.id}:${el.version},`;
    }
    if (fk !== frameKeyRef.current) {
      frameKeyRef.current = fk;
      setFrameKey(fk);
    }

    // O painel de código acompanha o que pode mudar o diagrama: os elementos dele, setas e textos presos.
    let count = 0;
    let sum = 0;
    for (const el of elements) {
      // Forma com papel feita à mão também conta: o painel de estilo vale para ela (#415).
      if (el.isDeleted || !(el.customData?.dsl || el.customData?.role || el.type === "arrow" || el.containerId)) continue;
      count++;
      sum = (sum + el.versionNonce) % 2147483647;
    }
    const ck = `${count}:${sum}`;
    if (ck !== codeKeyRef.current) {
      codeKeyRef.current = ck;
      setCodeKey(ck);
    }
  }, []);

  // Desenho que nasce num canvas vazio (modelo, código colado, IA) é enquadrado na área livre depois de montado (#567).
  // Até 760 px o painel de código é uma folha sobre o desenho: ele monta o desenho escondido e fecha no fim.
  const framing = useRef(false);
  const [quietCode, setQuietCode] = useState(false);
  const [frameRequest, setFrameRequest] = useState(0);
  const openForNewDrawing = useCallback(() => {
    framing.current = true;
    setQuietCode(true);
    setPanel("code");
  }, []);
  // Código colado no "Novo desenho": abre o painel e desenha.
  useEffect(() => {
    if (!engine || !sceneId) return;
    // O código só sai da fila quando o painel o trata (`dropPasted`): fechar antes não deixa o desenho vazio.
    const claim = claimPending(sceneId, sceneStamp(engine.elements()));
    if (claim.kind === "none") return;
    if (claim.kind === "stale") {
      // O desenho mudou depois de o código entrar na fila: não se troca o que a pessoa editou.
      notice("O desenho foi editado depois de o código ser colado, então o código não foi aplicado.");
      return;
    }
    setPasted(claim.code);
    openForNewDrawing();
  }, [engine, sceneId, notice, openForNewDrawing]);
  // Também vale para o código da IA: sem entrada na fila, `settlePending` não faz nada.
  const dropPasted = useCallback((clean: boolean) => {
    if (sceneId) settlePending(sceneId);
    setPasted(undefined);
    setQuietCode(false);
    if (!framing.current) return;
    framing.current = false;
    // Com erro ou aviso, o painel fica à vista.
    if (!clean) return;
    if (matchMedia("(max-width: 760px)").matches) setPanel(null);
    setFrameRequest((n) => n + 1);
  }, [sceneId]);
  // O código da IA entra como o colado: o painel abre e desenha. Com o painel já aberto ele é remontado, para ler o código novo.
  const [codeRun, setCodeRun] = useState(0);
  const aiWouldReplaceEdit = useCallback(
    () => !!engine && hasUnappliedEdit(codeFromScene(engine.elements()) ?? "", codeDraft.current),
    [engine],
  );
  // A edição aprovada na prévia entra do mesmo jeito: o painel de código a aplica, numa única troca do diagrama (um passo do histórico).
  const insertAiCode = useCallback((code: string) => {
    setPasted(code);
    setCodeRun((n) => n + 1);
    if (engine && isBlank(engine.elements())) openForNewDrawing();
    else setPanel("code");
  }, [engine, openForNewDrawing]);

  const onPointer = useCallback(
    (payload: { pointer: { x: number; y: number; tool: "pointer" | "laser" }; button: "up" | "down" }) => {
      const now = performance.now();
      const collab = collabRef.current;
      if (!collab?.online || now - lastPointer.current < 33 || collaborators.current.size === 0) return;
      lastPointer.current = now;
      collab.send({
        t: "pointer",
        pointer: payload.pointer,
        button: payload.button,
        selectedElementIds: pointerSelection(engine?.appState().selectedElementIds),
      });
    },
    [engine],
  );

  const persistLibrary = useCallback(
    (items: LibItem[]) => {
      setLibrary(items);
      if (!isMember) return;
      clearTimeout(libraryTimer.current);
      libraryTimer.current = setTimeout(() => void api.saveLibrary(items).catch(() => undefined), 1000);
    },
    [isMember],
  );

  // ------------------------------------------------------------ diagram style

  // `codeKey` muda quando o diagrama muda, inclusive por quem colabora.
  const diagramStyle = useMemo(
    () => (engine ? styleFromScene(engine.elements()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, codeKey],
  );
  const liveMap = useMemo(
    () => (engine && isMember ? readMap(engine.elements()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, isMember, codeKey],
  );
  const changeStyle = useCallback(
    (change: StyleChange) => {
      if (!engine) return;
      // Repintar um ícone de marca precisa do desenho dele.
      // Nó de ícone do time sem a figura no arquivo precisa dela antes de repintar.
      void ensureTeamPngs(teamIconsOf(engine.elements())).catch(() => undefined).then(() =>
        afterIcons(icons.current, (delta) => setStyleWaiting((n) => n + delta), () => {
          const { patches, files } = restyleForEditor(engine.elements(), change);
          engine.patchElements(patches, files);
        }),
      );
    },
    [engine],
  );

  // A vista (plana ou isométrica) muda a projeção, então refaz o layout: é o "Aplicar" do código com a chave `vista`
  // trocada, num passo só do histórico (#447).
  const [viewBusy, setViewBusy] = useState(false);
  const changeView = useCallback(
    async (view: DiagramView) => {
      if (!engine || viewBusy) return;
      const code = codeFromScene(engine.elements());
      if (!code) return;
      const next = withStyle(code, { view }, true);
      const parsed = parseCode(next);
      if (parsed.errors.length) return notice(parsed.errors[0].message);
      setViewBusy(true);
      try {
        await drawKeepingHand(engine, parsed.diagram, next, ensureTeamPngs, () => true, (warnings) => warnings.forEach((w) => notice(w.message)));
      } catch {
        notice("Não foi possível trocar a vista do diagrama.");
      } finally {
        setViewBusy(false);
      }
    },
    [engine, viewBusy, notice],
  );

  // O estilo em vigor é o do desenho: o que ele escolheu, ou o padrão do workspace. O compilador (desenho novo,
  // geração por IA) e o repintor leem dele.
  useEffect(() => {
    if (!loaded || !isMember) return;
    let live = true;
    setStyleId(loaded.scene.styleId ?? null);
    api
      .teamStyles()
      .then((v) => {
        if (!live) return;
        setTeamStyles(v.styles);
        const mine = v.styles.find((s) => s.id === loaded.scene.styleId) ?? v.styles.find((s) => s.default);
        if (!mine) return;
        applyTeamStyle(mine.style);
        setTeamStyleSource(async () => mine.style);
      })
      .catch(() => {
        if (live) notice("Não foi possível carregar os estilos do time. O desenho segue com o estilo atual.");
      });
    return () => {
      live = false;
    };
  }, [loaded, isMember, notice]);

  const pickStyle = useCallback(
    (entry: TeamStyleEntry) => {
      if (!sceneId) return;
      applyTeamStyle(entry.style);
      setTeamStyleSource(async () => entry.style);
      setStyleId(entry.id);
      // Um só pedido ao desenho: as cinco chaves e a paleta do estilo escolhido.
      changeStyle({ style: { ...aspectsOf(entry.style), palette: undefined } });
      api
        .patchScene(sceneId, { styleId: entry.id })
        .catch((e) => notice(e instanceof ApiError ? e.message : "Não foi possível guardar o estilo do desenho."));
    },
    [sceneId, changeStyle, notice],
  );

  // ------------------------------------------------------------ title

  const commitTitle = async () => {
    const next = title.trim() || "Sem título";
    setTitle(next);
    if (!sceneId || next === loaded?.scene.title) return;
    try {
      await api.patchScene(sceneId, { title: next });
      if (loaded) loaded.scene.title = next;
    } catch (e) {
      notice(e instanceof ApiError ? e.message : "Não foi possível renomear.");
    }
  };

  // ------------------------------------------------------------ theme

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setThemeState(next);
  };

  // ------------------------------------------------------------ presentation

  const slides = useMemo(
    () => (engine ? slidesOf(engine.elements().filter((e) => !e.isDeleted), slideOrder) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, slideOrder, frameKey],
  );

  const source = useCallback(
    () => ({
      elements: engine!.elements().filter((e) => !e.isDeleted),
      appState: engine!.appState(),
      files: engine!.files(),
    }),
    [engine],
  );

  const startPresenting = useCallback(
    (index: number) => {
      if (!slides.length) {
        // Quem abre por link não tem o painel de slides: só o aviso.
        if (!isMember) return notice("Este desenho não tem slides para apresentar.");
        notice("Crie slides (tecla F) para definir a apresentação.");
        setView("canvas");
        setPanel("slides");
        return;
      }
      setView("canvas");
      setPanel(null);
      setPlacing(false);
      setOpenThread(null);
      setPresenting(Math.min(index, slides.length - 1));
      void rootRef.current?.requestFullscreen?.().catch(() => undefined);
    },
    [slides.length, notice, isMember],
  );

  const stopPresenting = useCallback(() => {
    setPresenting(null);
    setLaser(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  const fitSlide = useCallback(
    (animate: boolean) => {
      if (presenting === null || !engine) return;
      const frame = slides[presenting];
      if (frame) engine.fitElement(frame.id, animate);
    },
    [presenting, engine, slides],
  );

  useEffect(() => {
    if (presenting === null || !engine) return;
    engine.setFrameRendering({ enabled: true, name: false, outline: false, clip: true });
    return () => {
      engine.setFrameRendering({ enabled: true, name: true, outline: true, clip: true });
      engine.setTool("selection");
    };
  }, [presenting === null, engine]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (presenting === null) return;
    // The canvas resizes when entering fullscreen; fit once now and again after it.
    fitSlide(true);
    const refit = () => setTimeout(() => fitSlide(false), 60);
    const onFullscreen = () => {
      if (!document.fullscreenElement) stopPresenting();
      else refit();
    };
    const onKey = (e: KeyboardEvent) => {
      const action = presentKey(e.key, e.target);
      if (!action) return;
      e.stopPropagation();
      // Sem `preventDefault` o navegador aciona o botão em foco (#575).
      if (action === "press") return;
      e.preventDefault();
      if (action === "exit") stopPresenting();
      else setPresenting((i) => (i === null ? i : Math.max(0, Math.min(slides.length - 1, i + (action === "next" ? 1 : -1)))));
    };
    window.addEventListener("resize", refit);
    document.addEventListener("fullscreenchange", onFullscreen);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("resize", refit);
      document.removeEventListener("fullscreenchange", onFullscreen);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [presenting, fitSlide, slides.length, stopPresenting]);

  // A presentation link opens straight into the first slide.
  const autoPresented = useRef(false);
  useEffect(() => {
    if (present && engine && slides.length && !autoPresented.current) {
      autoPresented.current = true;
      setPresenting(0);
    }
  }, [present, engine, slides.length]);

  // O fluxo animado (#385): só desta tela, nada vai para o desenho nem para quem está junto.
  const motion = useMotion({
    engine,
    subscribe: onSceneChange,
    selected,
    slideId: presenting === null ? null : (slides[presenting]?.id ?? null),
    covered: view === "document" && presenting === null && !embed,
    dark: theme === "dark",
    onNotice: notice,
  });

  const reorderSlides = (ids: string[]) => {
    setSlideOrder(ids);
    if (sceneId) void api.patchScene(sceneId, { slideOrder: ids }).catch(() => notice("Não foi possível salvar a ordem."));
  };

  // ------------------------------------------------------------ comments

  const focusComment = (c: Comment) => {
    engine?.centerOn(c.x, c.y);
    setOpenThread(c.id);
  };

  const openComments = useMemo(() => threadsOf(comments).filter((t) => !t.root.resolvedAt).length, [comments]);
  const inCallCount = call.peers.size + (call.inCall ? 1 : 0);
  const canCall = access?.canCall === true && !suspended;
  const joinCall = () => (callNoticeSeen() ? void callRef.current?.join() : setCallNotice(true));
  // Com quem há conexão de mídia aberta: quem recebe o microfone e a tela desta pessoa.
  const linked = [...call.peers.entries()].filter(([, p]) => p.connected).map(([id]) => ({ id, name: peerLabel(peers.find((x) => x.id === id) ?? { name: "Alguém" }) }));
  const screens = [...call.peers.entries()].filter(([, p]) => p.screen);

  // ------------------------------------------------------------ files, clear, library

  /** `draw` é o padrão; `excalidraw` é a saída compatível, pedida à parte no menu. */
  const saveFile = (ext: "draw" | "excalidraw" = "draw") => {
    if (!engine) return;
    download(new Blob([engine.serialize(ext, slides.map((f) => f.id))], { type: "application/json" }), `${safeName(title)}.${ext}`);
  };

  // draw.io e Visio: o mesmo conversor do workspace, baixado no primeiro uso.
  const exportAs = async (ext: "drawio" | "vsdx") => {
    if (!engine) return;
    try {
      const { exportForeign } = await import("../pages/workspace/files");
      const elements = engine.elements().filter((e) => !e.isDeleted);
      download(await exportForeign(ext, elements, engine.files(), title.trim() || "Sem título"), `${safeName(title)}.${ext}`);
    } catch {
      notice("Não foi possível exportar o desenho.");
    }
  };

  // O motor tem um atalho próprio de salvar, com a extensão dele: o app trata o atalho antes.
  const saveShortcut = useRef(saveFile);
  saveShortcut.current = saveFile;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) saveShortcut.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // "Caber na tela" (#194): o botão e o atalho Shift+1 usam a mesma conta, que desconta a barra, o dock e a folha do painel.
  const fitAll = () => engine?.zoomToFit(canvasBox.current ? measureFitRoom(canvasBox.current) : undefined);
  const fitShortcut = useRef(fitAll);
  fitShortcut.current = fitAll;
  // Um instante depois: os painéis que abrem ou fecham com o desenho novo já estão no lugar.
  useEffect(() => {
    if (!frameRequest) return;
    const timer = setTimeout(() => fitShortcut.current(), 100);
    return () => clearTimeout(timer);
  }, [frameRequest]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Digit1" || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true'], dialog[open], [data-modal]")) return;
      if (presentingRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) fitShortcut.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Conversa (#561): de quem edita como membro. Com a IA desligada no workspace ela continua aqui, e o painel diz o que fazer.
  const canChat = isMember && canEdit && !!me?.features.ai;
  const chat = useConversation({ engine, sceneId, box: canvasBox, fit: fitAll });

  // Ctrl/Cmd+Shift+E: a janela de exportar é a do app (o atalho da biblioteca fica preso no canvas).
  // Não abre por cima de outra janela nem durante a apresentação.
  const presentingRef = useRef(false);
  presentingRef.current = presenting !== null;
  useEffect(() => {
    if (embed) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== "e") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !presentingRef.current && !document.querySelector("dialog[open], [data-modal]")) setExportOpen(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [embed]);

  const openScene = async (scene: ReturnType<typeof readSceneFile>) => {
    if (!engine) return;
    try {
      const { elements, files, slides: order, notices } = await scene;
      engine.replaceScene(elements, Object.values(files));
      if (order.length) reorderSlides(order);
      if (notices.length) notice(`Aberto com ressalvas: ${notices.slice(0, 3).join("; ")}.`);
    } catch (e) {
      notice(e instanceof Error ? e.message : "Não foi possível abrir o arquivo.");
    }
  };

  const clearScene = () => {
    engine?.clear();
    setClearOpen(false);
  };

  const saveSelectionToLibrary = () => {
    if (!engine || !selected.length) return;
    const stamp = new Date().toLocaleString("pt-BR");
    const item: LibItem = {
      id: crypto.randomUUID(),
      status: "unpublished",
      elements: selected.map((e) => ({ ...e })),
      created: Date.now(),
      name: `Seleção de ${stamp}`,
    };
    persistLibrary([item, ...library]);
    notice("Elementos guardados na biblioteca.");
  };

  /** Copies a library item with new ids, centred on the view, and selects the copy. */
  const insertLibraryItem = (item: LibItem) => {
    if (!engine) return;
    const ids = new Map<string, string>();
    for (const e of item.elements) ids.set(e.id, crypto.randomUUID());
    const minX = Math.min(...item.elements.map((e) => e.x));
    const minY = Math.min(...item.elements.map((e) => e.y));
    const s = engine.appState();
    const cx = s.width / 2 / s.zoom.value - s.scrollX;
    const cy = s.height / 2 / s.zoom.value - s.scrollY;
    const copies = item.elements.map((e) => ({
      ...e,
      id: ids.get(e.id),
      x: e.x - minX + cx,
      y: e.y - minY + cy,
      frameId: typeof e.frameId === "string" ? (ids.get(e.frameId) ?? null) : null,
      groupIds: [],
    }));
    engine.addElements(copies);
    engine.select([...ids.values()]);
  };

  const insertIcon = async (icon: string, name: string, caption: string) => {
    if (!engine) return;
    if (icon.startsWith("piece:")) {
      // A peça isométrica (#451) entra como uma figura só: sem quadrado, nome nem legenda.
      const s = engine.appState();
      let cx = s.width / 2 / s.zoom.value - s.scrollX;
      const cy = s.height / 2 / s.zoom.value - s.scrollY;
      const near = () => engine.elements().some((e) => !e.isDeleted && Math.abs(e.x + e.width / 2 - cx) < PIECE_SIZE / 2 && Math.abs(e.y + e.height / 2 - cy) < PIECE_SIZE / 2);
      for (let i = 0; i < 8 && near(); i++) cx += PIECE_SIZE + 8;
      const piece = pieceNode({ icon, cx, cy, id: () => crypto.randomUUID() });
      if (!piece) return notice("Essa peça não está mais disponível.");
      engine.addFiles([piece.file]);
      engine.addElements(piece.elements);
      engine.select(piece.elements.map((e) => e.id as string));
      return;
    }
    try {
      await ensureTeamPngs([icon]);
    } catch {
      return notice("Não foi possível baixar esse ícone.");
    }
    const s = engine.appState();
    let cx = s.width / 2 / s.zoom.value - s.scrollX;
    const cy = s.height / 2 / s.zoom.value - s.scrollY;
    // Um atrás do outro vão lado a lado, não empilhados no meio.
    const taken = () => engine.elements().some((e) => !e.isDeleted && e.type === "rectangle" && Math.abs(e.x + e.width / 2 - cx) < 90 && Math.abs(e.y + e.height / 2 - cy) < 60);
    for (let i = 0; i < 8 && taken(); i++) cx += 120;
    // Nem o rótulo de um vizinho (nome longo) pode ficar por baixo do novo (#204).
    cx = freeSlot(engine.elements().filter((e) => !e.isDeleted && e.type !== "image"), cx, cy, name, caption);
    const node = iconNode({ icon, name, caption, cx, cy, id: () => crypto.randomUUID() });
    if (!node) return notice("Esse ícone não está mais disponível.");
    engine.addFiles([node.file]);
    engine.addElements(node.elements);
    engine.select(node.elements.map((e) => e.id as string));
  };

  // ------------------------------------------------------------ menu

  const menuItems: MenuItem[] = [
    ...(isMember ? [{ label: "Voltar aos desenhos", onSelect: () => backToList() }] : []),
    { label: "Apresentar", onSelect: () => startPresenting(0) },
    ...motion.menuItems,
    // Below md these live only here; the header shows them on wider screens.
    ...(!canCall
      ? []
      : call.inCall
      ? [
          { label: call.muted ? "Ligar microfone" : "Desligar microfone", onSelect: () => callRef.current?.toggleMute() },
          { label: call.sharing ? "Parar de compartilhar tela" : "Compartilhar tela", onSelect: () => void callRef.current?.toggleScreen() },
          { label: `Sair da chamada (${inCallCount})`, onSelect: () => callRef.current?.leave(), destructive: true },
        ]
      : [{ label: "Entrar na chamada", onSelect: joinCall }]),
    ...(access?.canComment ? [{ label: "Comentários", onSelect: () => toggle("comments") }] : []),
    ...(isMember ? [{ label: "Histórico de versões", onSelect: () => toggle("history") }] : []),
    ...(liveMap ? [{ label: "Mapa vivo", onSelect: () => toggle("map") }] : []),
    { label: "Slides", onSelect: () => toggle("slides") },
    ...(isMember ? [{ label: "Código do diagrama", onSelect: () => toggle("code"), disabled: !engine }] : []),
    ...(canChat ? [{ label: "Conversar com o Draw", onSelect: () => toggle("chat"), disabled: !engine }] : []),
    ...(canEdit ? [{ label: "Abrir arquivo…", onSelect: () => fileRef.current?.click() }] : []),
    { label: "Salvar em arquivo", onSelect: () => saveFile(), disabled: !engine },
    { label: "Buscar no desenho", onSelect: () => openPanel("search") },
    ...(canEdit && ai ? [{ label: "Texto para diagrama (IA)", onSelect: () => setAiOpen(true), disabled: !engine }] : []),
    // Fora da barra de ferramentas (#202): com o botão lá, a barra passava da altura a 1280 x 800 e a Biblioteca saía da vista.
    ...(canEdit && ai ? [{ label: reviewing ? "Revisando…" : "Revisar arquitetura e segurança", onSelect: review, disabled: reviewing }] : []),
    { label: "Exportar imagem…", onSelect: () => setExportOpen(true), disabled: !engine },
    { label: "Outros formatos…", onSelect: () => setFormatsOpen(true), disabled: !engine },
    ...(canEdit ? [{ label: "Destravar tudo", onSelect: () => engine?.unlockAll(), disabled: !engine }] : []),
    ...(canEdit ? [{ label: "Limpar o desenho", onSelect: () => setClearOpen(true), destructive: true, separatorBefore: true }] : []),
    { label: "Atalhos de teclado", onSelect: () => setHelpOpen(true), separatorBefore: true },
    { label: theme === "dark" ? "Tema claro" : "Tema escuro", onSelect: toggleTheme },
  ];

  // ------------------------------------------------------------ menu de contexto

  const hasSelection = selected.length > 0;
  const key = (cmd: ShortcutCommand) => formatHint(commandKey(cmd, IS_MAC), IS_MAC);
  const modKey = (label: string) => formatHint({ key: label, label, mod: true }, IS_MAC);

  // Copiar como imagem: a seleção com o texto preso às formas, ou o desenho inteiro sem seleção.
  const copyImage = async (format: "png" | "svg") => {
    if (!engine) return;
    notice(
      await copyImageTo(format, selected.map((el) => el.id), { elements: engine.elements(), appState: engine.appState(), files: engine.files() }, {
        render: (source, area) => renderArea(source, area, { margin: false, background: "paper", footer: null }),
        raster: rasterPng,
        write: (item) => navigator.clipboard.write([new ClipboardItem(item)]),
      }),
    );
  };

  // Colar: o erro da leitura da área de transferência chega ao usuário, não some.
  const pasteAt = (at?: { x: number; y: number }) =>
    engine?.paste(at).catch((err: unknown) => notice(err instanceof Error ? err.message : "Não foi possível colar."));

  /** A seleção vira uma figura no fim do documento, ou onde o cursor dele estiver. */
  const sendToDocument = () => {
    const ref = figureFor(selected);
    const slide = slides.findIndex((f) => f.id === ref.ids[0]);
    setFigureRequest({ figure: { ...ref, caption: ref.source === "slide" && slide >= 0 ? slideName(slides[slide], slide) : "" } });
    showView("document");
  };

  const contextItems: ContextItem[] = [
    { label: "Copiar", inGesture: true, hint: modKey("C"), disabled: !hasSelection, onSelect: () => engine?.copy() },
    { label: "Colar", inGesture: true, hint: modKey("V"), disabled: !canEdit || !engine, onSelect: () => void pasteAt(ctx ?? undefined) },
    { label: "Duplicar", hint: key("duplicate"), disabled: !canEdit || !hasSelection, onSelect: () => engine?.command("duplicate") },
    { label: "Trazer para o topo", hint: key("bringToFront"), disabled: !canEdit || !hasSelection, separatorBefore: true, onSelect: () => engine?.command("bringToFront") },
    { label: "Trazer para frente", hint: key("bringForward"), disabled: !canEdit || !hasSelection, onSelect: () => engine?.command("bringForward") },
    { label: "Enviar para trás", hint: key("sendBackward"), disabled: !canEdit || !hasSelection, onSelect: () => engine?.command("sendBackward") },
    { label: "Enviar para o fundo", hint: key("sendToBack"), disabled: !canEdit || !hasSelection, onSelect: () => engine?.command("sendToBack") },
    { label: "Levar para o documento", disabled: !canEdit || !hasSelection, separatorBefore: true, onSelect: sendToDocument },
    { label: "Envolver em slide", disabled: !canEdit || !hasSelection, onSelect: () => engine?.command("wrapInFrame") },
    ...motion.contextItems(ctx),
    { label: "Copiar como PNG", inGesture: true, disabled: !engine, separatorBefore: true, onSelect: () => void copyImage("png") },
    { label: "Copiar como SVG", inGesture: true, disabled: !engine, onSelect: () => void copyImage("svg") },
    { label: "Excluir", hint: key("delete"), destructive: true, disabled: !canEdit || !hasSelection, separatorBefore: true, onSelect: () => engine?.command("delete") },
  ];

  // ------------------------------------------------------------ render

  if (fatal) {
    return (
      <Screen>
        <p>{fatal}</p>
        {isMember && <Action onClick={() => backToList()}>Voltar aos desenhos</Action>}
      </Screen>
    );
  }
  if (!loaded || !initialData) {
    return <Screen muted>Abrindo o desenho…</Screen>;
  }

  const isPresenting = presenting !== null;
  const bare = embed || isPresenting;
  // Os painéis são do canvas: abrir um deles sai do documento.
  const openPanel = (p: Panel) => {
    setView("canvas");
    setQuietCode(false);
    setPanel(p);
  };
  const toggle = (p: Panel) => openPanel(panel === p ? null : p);
  const saved = worstSave(saveState, doc.save);
  const onDocument = view === "document" && !bare;
  const zoom = viewport.zoom.value;
  const onTool = (t: EngineTool) => {
    if (engine && sceneReady) return engine.setTool(t, toolLocked);
    wantedTool.current = t;
    setTool(t);
  };
  const dark = theme === "dark";

  return (
    <div className={cn("ui-theme flex h-dvh min-h-0 flex-col bg-background font-ui text-sm text-foreground", isPresenting && "presenting")} ref={rootRef}>
      {!bare && !isMember && (
        <GuestHeader
          title={title}
          ownerName={loaded.scene.ownerName}
          canEdit={canEdit}
          status={saved === "error" ? saveLabel.error : online ? "" : "Reconectando…"}
          failed={saved === "error"}
          guestName={loaded.access.name}
          peers={peers}
          onPresent={() => startPresenting(0)}
          onExport={() => setExportOpen(true)}
          tabs={<ViewTabs view={view} onView={showView} className="max-md:hidden" />}
        />
      )}

      {!bare && isMember && (
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3">
          <IconButton label="Voltar aos desenhos" onClick={() => backToList()}>
            <Icon icon={ArrowLeft} />
          </IconButton>
          {/* A 390 px, com gente no desenho, a marca cede 32 px ao título (#99). */}
          <Sakura className={cn("size-6 shrink-0", peers.length > 0 && "max-md:hidden")} />
          <div className="flex min-w-0 flex-col">
            {canEdit ? (
              <input
                className="h-6 w-40 max-w-full min-w-0 text-ellipsis rounded-md! border! border-transparent! bg-transparent! px-1! py-0! text-sm font-medium outline-none hover:ring-1 hover:ring-foreground/20 focus:ring-1 focus:ring-foreground/20 md:w-56"
                value={title}
                aria-label="Título do desenho"
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => void commitTitle()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            ) : (
              <strong className="truncate px-1 text-sm font-medium">{title}</strong>
            )}
            <span role="status" className={cn("truncate px-1 text-xs", saved === "error" ? "text-destructive" : "text-muted-foreground")}>
              {loaded.scene.deletedAt ? "Na lixeira · somente leitura" : canEdit ? saveLabel[saved] : "Somente leitura"}
              {!online && !suspended && " · reconectando…"}
            </span>
          </div>

          <ViewTabs view={view} onView={showView} className="max-md:hidden" />
          <span className="flex-1" />

          {peers.length > 0 && (
            <span className="flex shrink-0 pr-1" title={peers.map(peerLabel).join(", ")}>
              {peers.slice(0, 4).map((p) => (
                <span
                  key={p.id}
                  data-guest={p.guest === true || undefined}
                  className={cn("-ml-1.5 flex size-7 items-center justify-center rounded-full border-2 border-background bg-secondary text-xs font-semibold max-md:hidden first:ml-0", p.guest === true && GUEST_AVATAR)}
                >
                  {p.name.slice(0, 1).toUpperCase()}
                </span>
              ))}
              {peers.length > 4 && <span className="-ml-1.5 flex size-7 items-center justify-center rounded-full border-2 border-background bg-muted text-xs max-md:hidden">+{peers.length - 4}</span>}
              {/* A 390 px o cabeçalho não comporta uma pilha: um só círculo de 28 px, com a inicial de quem está
                  sozinho ou a contagem, deixa o espaço ao título (#99). */}
              <span
                role="img"
                aria-label={peers.length === 1 ? peerLabel(peers[0]) : `${peers.length} pessoas no desenho`}
                className={cn("flex size-7 items-center justify-center rounded-full border-2 border-background bg-secondary text-xs font-semibold md:hidden", peers.length === 1 && peers[0].guest === true && GUEST_AVATAR)}
              >
                {peers.length === 1 ? peers[0].name.slice(0, 1).toUpperCase() : peers.length}
              </span>
            </span>
          )}

          {/* Entre 768 e 1024 px o cabeçalho não comporta todos: código, histórico e slides ficam só no menu,
              onde já estão, e o título do desenho continua legível (#236). */}
          {canCall && (
          <IconButton
            label="Chamada"
            title={call.inCall ? "Sair da chamada" : "Chamada de voz com quem está no desenho. Os participantes podem ver o seu endereço IP"}
            pressed={call.inCall}
            onClick={() => (call.inCall ? callRef.current?.leave() : joinCall())}
            className={cn("max-md:hidden", inCallCount > 0 && "w-auto px-2")}
          >
            <Icon icon={Phone} />
            {inCallCount > 0 && <span className="ml-1 text-xs">{inCallCount}</span>}
          </IconButton>
          )}

          {access?.canComment && (
            <IconButton label="Comentários" pressed={panel === "comments"} onClick={() => toggle("comments")} className="w-auto px-2 max-md:hidden">
              <Icon icon={MessageSquare} />
              {openComments > 0 && <span className="ml-1 text-xs">{openComments}</span>}
            </IconButton>
          )}
          <IconButton label="Código do diagrama" pressed={panel === "code"} onClick={() => toggle("code")} className="max-lg:hidden">
            <Icon icon={Code} />
          </IconButton>
          {canChat && (
            <IconButton label="Conversar com o Draw" pressed={panel === "chat"} onClick={() => toggle("chat")} className="max-lg:hidden">
              <Icon icon={MessagesSquare} />
            </IconButton>
          )}
          <IconButton label="Histórico" pressed={panel === "history"} onClick={() => toggle("history")} className="max-lg:hidden">
            <Icon icon={HistoryIcon} />
          </IconButton>
          {liveMap && (
            <IconButton label="Mapa vivo" pressed={panel === "map"} onClick={() => toggle("map")} className="max-md:hidden">
              <Icon icon={Network} />
            </IconButton>
          )}
          <IconButton label="Apresentar" onClick={() => startPresenting(0)} className="max-md:hidden">
            <Icon icon={PresentationIcon} />
          </IconButton>
          <IconButton label="Slides" pressed={panel === "slides"} onClick={() => toggle("slides")} title="Slides" className="max-lg:hidden">
            <Icon icon={Frame} />
          </IconButton>
          <Button size="sm" onClick={() => setShareOpen(true)}>
            {/* Mesmo motivo de `Action` em controls.tsx. */}
            <span className="text-primary-foreground">Compartilhar</span>
          </Button>
          <IconButton label={dark ? "Tema claro" : "Tema escuro"} onClick={toggleTheme} className="max-md:hidden">
            <Icon icon={dark ? Sun : Moon} />
          </IconButton>
          <MainMenu items={menuItems} />
        </header>
      )}

      {!bare && <ViewTabs view={view} onView={showView} className="mx-3 my-1.5 md:hidden" />}

      {suspended && !bare && (
        <div role="status" className="flex items-center gap-2.5 border-b border-border bg-muted px-4 py-2 text-sm text-muted-foreground">
          <Icon icon={TriangleAlert} className="shrink-0" />
          <span>Este workspace foi suspenso pela plataforma: dá para ver e exportar, mas não para alterar.</span>
        </div>
      )}

      {call.error && !bare && (
        <div role="alert" className="flex items-center gap-3 border-b border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive-ink">
          <span className="flex-1">{call.error}</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Fechar" onClick={() => setCall((c) => ({ ...c, error: "" }))} className="!text-destructive-ink hover:!bg-destructive/10">
            <Icon icon={X} />
          </Button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* Com o laser, o ponteiro só aponta: o clique não chega ao canvas, que em apresentação arrastaria o slide.
            O movimento chega, e é ele que leva o laser a quem está junto. */}
        <div
          ref={canvasBox}
          className={cn("relative min-w-0 flex-1 overflow-hidden", laser && "[&_canvas]:cursor-none!")}
          onPointerDownCapture={(e) => laser && e.stopPropagation()}
          onPointerMove={(e) => {
            const dot = laserDot.current;
            if (!dot) return;
            const box = e.currentTarget.getBoundingClientRect();
            dot.style.transform = `translate(${e.clientX - box.left}px, ${e.clientY - box.top}px)`;
            dot.style.opacity = "1";
          }}
        >
          <EngineCanvas
            theme={theme}
            initialData={initialData}
            readOnly={!canEdit || isPresenting}
            collaborating={peers.length > 0}
            onReady={setEngine}
            onChange={onChange}
            onPointer={onPointer}
            onLibraryChange={(items) => persistLibrary(items as LibItem[])}
            onHelp={() => !bare && setHelpOpen(true)}
            onLink={() => {
              const ids = Object.keys(engine?.appState().selectedElementIds ?? {});
              if (!bare && ids.length === 1) setLinkFor(ids[0]);
            }}
            onLinkOpen={linkOpener(setLinkPreview, openInNewTab)}
            onContextMenu={(p) => !bare && setCtx(p)}
            onOpenDropped={(scene) => void openScene(scene)}
          />
          {motion.layer}
          {/* A grade é só de quem está editando: fora da apresentação, do link de leitura e do export. */}
          {canEdit && !bare && <div aria-hidden="true" className="paper-grid" style={gridStyle(viewport)} />}
          {showStartCard({ canEdit, bare, ai, engineReady: !!engine, blank, closed: startClosed, panelOpen: panel !== null, aiOpen }) && engine && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4 pl-16 max-sm:items-start max-sm:pt-16">
              <StartCard
                onCode={insertAiCode}
                onTemplate={(t) => {
                  if (t.code !== undefined) return insertAiCode(t.code);
                  engine.addElements(t.elements());
                  setFrameRequest((n) => n + 1);
                }}
                onPasteCode={() => setPanel("code")}
                onClose={() => setStartClosed(true)}
              />
            </div>
          )}
          {panel === "chat" && canChat && !bare && engine && <ChatMarks chat={chat} engine={engine} subscribe={onSceneChange} />}
          {ctx && !bare && <ContextMenu at={ctx} items={contextItems} onClose={closeCtx} />}
          {laser && (
            <span ref={laserDot} aria-hidden="true" data-laser className="pointer-events-none absolute left-0 top-0 z-30 -ml-2 -mt-2 size-4 rounded-full bg-[var(--laser)] opacity-0 shadow-[0_0_0_10px_color-mix(in_oklab,var(--laser)_20%,transparent)]" />
          )}
          {!bare && isMember && access?.canComment && (
            <CommentLayer
              comments={comments}
              sceneApi={sceneApi}
              viewport={viewport}
              placing={placing}
              onPlaced={() => setPlacing(false)}
              onChanged={loadComments}
              onError={notice}
              userId={me?.user.id ?? null}
              isAdmin={me?.user.role === "admin"}
              openThread={openThread}
              setOpenThread={setOpenThread}
              members={members}
            />
          )}

          {!bare && (
            <>
              {!isMember && canEdit && (
                <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex justify-center">
                  <GuestToolbar tool={tool} onTool={onTool} />
                </div>
              )}
              <div data-fit-cover="left" className={cn("pointer-events-none absolute left-3 z-10 flex items-start gap-3 max-[760px]:z-[15]", "top-3", !isMember && "max-md:top-16", call.inCall && "[&_aside]:max-h-[calc(100dvh-12rem)] max-md:[&_aside]:max-h-[calc(100dvh-15rem)]")}>
                {isMember && (
                <div className="pointer-events-auto">
                  <Toolbar
                    tool={tool}
                    locked={toolLocked}
                    canEdit={canEdit}
                    onTool={onTool}
                    onLock={() => engine?.setTool(tool, !toolLocked)}
                    onAi={ai && canEdit ? () => setAiOpen(true) : undefined}
                    onLibrary={isMember && canEdit ? () => toggle("library") : undefined}
                    libraryOpen={panel === "library"}
                  />
                </div>
                )}
                {canEdit && isMember && selected.length === 0 && diagramStyle && (
                  // Até 1100 px os dois painéis juntos cobririam o papel, e a conversa é sobre o que se vê nele (#561).
                  <div className={cn("pointer-events-auto", panel === "chat" && "min-[761px]:max-[1101px]:hidden")}>
                    <DiagramStylePanel style={diagramStyle} waiting={styleWaiting > 0} teamStyles={teamStyles} styleId={styleId} onPick={pickStyle} onChange={(style) => changeStyle({ style })} onView={(view) => void changeView(view)} viewBusy={viewBusy} />
                  </div>
                )}
                {canEdit && selected.length > 0 && engine && (
                  // Na tela estreita, o mapa vivo leva a um elemento selecionado: as propriedades o cobririam.
                  <div className={cn("pointer-events-auto", sheetArmed && "max-[760px]:pointer-events-none", panel === "map" && "max-[760px]:hidden", panel === "chat" && "max-[1101px]:hidden")}>
                    <Properties
                      engine={engine}
                      selected={selected}
                      theme={theme}
                      canEdit={canEdit}
                      commenting={placing}
                      onCommand={(c) => engine.command(c)}
                      onRole={(ids, role) => changeStyle({ role: { ids, role } })}
                      onComment={isMember ? () => setPlacing((v) => !v) : undefined}
                      onLink={() => setLinkFor(selected.length === 1 ? selected[0].id : null)}
                    />
                  </div>
                )}
              </div>

              <div data-fit-cover="bottom" className="pointer-events-none absolute bottom-3 left-3 z-10">
                <ZoomDock
                  zoom={zoom}
                  canEdit={canEdit}
                  onZoom={(d) => engine?.zoomTo(d > 0 ? zoom * 1.25 : zoom / 1.25)}
                  onFit={fitAll}
                  onReset={() => engine?.zoomTo(1)}
                  onCommand={(c) => engine?.command(c)}
                  zoomOnly={!isMember}
                />
              </div>
              {isMember ? (
                <div className="pointer-events-none absolute bottom-3 right-3 z-10">
                  <HelpButton onClick={() => setHelpOpen(true)} />
                </div>
              ) : (
                !canEdit && (
                  <p className="pointer-events-none absolute bottom-3 right-3 z-10 max-w-[calc(100%-1.5rem)] rounded-4xl border border-border bg-card px-3.5 py-2 text-xs text-muted-foreground max-sm:bottom-16">
                    Este link permite só visualizar. Peça edição a quem compartilhou.
                  </p>
                )
              )}
              {toast && !onDocument && (
                <div
                  className={cn(
                    "pointer-events-none absolute left-1/2 z-20 -translate-x-1/2",
                    // Na página do link, abaixo de 1280 px o aviso sobe acima do zoom e, a quem só vê, do de somente leitura (#533).
                    call.inCall ? "bottom-32" : isMember ? "bottom-3" : canEdit ? "bottom-16 xl:bottom-3" : "bottom-16 max-sm:bottom-32 xl:bottom-3",
                    // A folha do painel cobre até 55% da altura a 390 px: o aviso sobe acima dela.
                    panel && !bare && "max-[760px]:bottom-[calc(55%+0.75rem)]",
                  )}
                >
                  <Toast message={toast} onClose={() => setToast("")} />
                </div>
              )}
            </>
          )}
        </div>

        {panel && !bare && (
          <aside data-panel data-fit-cover="bottom" onKeyDown={(e) => editsDrawing(e.key) && e.stopPropagation()} className={cn("my-3 mr-3 flex w-85 flex-none flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-foreground/10 max-[760px]:absolute max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:z-20 max-[760px]:m-0 max-[760px]:max-h-[55%] max-[760px]:w-auto max-[760px]:rounded-b-none max-[760px]:shadow-lg", quietCode && panel === "code" && "max-[760px]:hidden")}>
            <div className="flex shrink-0 items-center gap-2 border-b border-border py-2.5 pl-4 pr-3">
              <h2 className="flex-1 text-base font-medium">{PANEL_TITLES[panel]}</h2>
              <IconButton label="Fechar painel" onClick={() => setPanel(null)} className="size-8">
                <Icon icon={X} />
              </IconButton>
            </div>
            {panel === "comments" && (
              <CommentsPanel
                comments={comments}
                sceneApi={sceneApi}
                onChanged={loadComments}
                onError={notice}
                canComment={!!access?.canComment}
                canResolve={me != null}
                placing={placing}
                onPlace={() => setPlacing((v) => !v)}
                onFocus={focusComment}
              />
            )}
            {panel === "history" && sceneId && engine && (
              <HistoryPanel
                sceneId={sceneId}
                canEdit={canEdit}
                files={() => engine.files()}
                flush={() => syncRef.current?.flush() ?? Promise.resolve()}
                onRestored={() => void syncRef.current?.resync().catch(() => undefined)}
                onError={notice}
                autoDays={me?.retention.autoVersionDays}
              />
            )}
            {(panel === "library" || panel === "search" || panel === "code") && (
              <PanelBody className="gap-2.5">
              {(panel === "library" || panel === "code") && !iconsReady && (
                <p role="status" className="text-xs text-muted-foreground">Carregando os ícones…</p>
              )}
              {panel === "library" && iconsReady && (
                <LibraryPanel
                  items={library}
                  selectedCount={selected.length}
                  canManageIcons={!!me && me.user.role !== "viewer"}
                  onInsertIcon={insertIcon}
                  onSave={saveSelectionToLibrary}
                  onInsert={insertLibraryItem}
                  onRemove={(id) => persistLibrary(library.filter((i) => i.id !== id))}
                />
              )}
              {panel === "search" && engine && (
                <SearchPanel
                  elements={engine.elements()}
                  onPick={(el) => {
                    engine.select([el.id]);
                    engine.centerOn(el.x, el.y);
                  }}
                />
              )}
              {panel === "code" && engine && iconsReady && (
                <CodePanel
                  key={codeRun}
                  engine={engine}
                  canEdit={canEdit}
                  revision={codeKey}
                  initial={pasted}
                  onInitialUsed={dropPasted}
                  draft={codeDraft.current}
                  onDraft={keepDraft}
                  onAi={ai && canEdit ? () => setAiOpen(true) : undefined}
                />
              )}
              </PanelBody>
            )}
            {panel === "chat" && canChat && engine && (
              <ChatPanel chat={chat} selection={citedText(citeSelection(engine.elements(), new Set(selected.map((e) => e.id))))} hasDiagram={diagramStyle !== null && !diagramStyle.hand} />
            )}
            {panel === "map" && engine && <LiveMapPanel engine={engine} map={liveMap} comments={comments} />}
            {panel === "slides" && engine && (
              <SlidesPanel
                source={source}
                slides={slides}
                title={title}
                canEdit={canEdit && isMember}
                onReorder={reorderSlides}
                onPresent={startPresenting}
                onError={notice}
              />
            )}
          </aside>
        )}

        {/* Fora do canvas: a barra continua ao alcance também na aba do documento. A faixa cobre só o
            desenho, sem o painel lateral, e é a largura dela que decide se a barra sobe acima do zoom. */}
        {call.inCall && call.since !== null && !bare && (
          <div className={cn("@container pointer-events-none absolute inset-y-0 left-0 right-0 z-[31]", panel && "min-[761px]:right-88 max-[760px]:hidden")}>
            <CallBar
              since={call.since}
              count={inCallCount}
              linked={linked}
              muted={call.muted}
              sharing={call.sharing}
              onMute={() => callRef.current?.toggleMute()}
              onScreen={() => void callRef.current?.toggleScreen()}
              onLeave={() => callRef.current?.leave()}
            />
          </div>
        )}

        {docOpen && (
          <section aria-label="Documento do desenho" hidden={!onDocument} className="absolute inset-0 z-30 bg-background">
            <Suspense fallback={<p className="p-6 text-center text-muted-foreground">Abrindo o documento…</p>}>
              <DocumentPane
                sync={doc.sync}
                state={engine ? doc.state : "loading"}
                canEdit={canEdit}
                userName={loaded.access.name}
                dark={dark}
                active={onDocument}
                source={source}
                subscribe={onSceneChange}
                slides={slides.map((f, i) => ({ id: f.id, name: slideName(f, i) }))}
                selected={selected}
                request={figureRequest}
                onInserted={figureInserted}
                fileName={safeName(title)}
                onDownload={download}
                onNotice={notice}
              />
            </Suspense>
            {toast && (
              <div className={cn("pointer-events-none absolute left-1/2 z-20 -translate-x-1/2", call.inCall ? "bottom-32" : "bottom-3")}>
                <Toast message={toast} onClose={() => setToast("")} />
              </div>
            )}
          </section>
        )}
      </div>

      {screens.map(([id, p]) => (
        <ScreenView key={id} stream={p.screen!} name={peerLabel(peers.find((x) => x.id === id) ?? { name: "Tela" })} />
      ))}

      {isPresenting && (
        <PresentBar
          index={presenting}
          total={slides.length}
          name={slides[presenting] ? slideName(slides[presenting], presenting) : ""}
          laser={laser}
          onGo={setPresenting}
          onLaser={() => {
            engine?.setTool(laser ? "selection" : "laser");
            setLaser(!laser);
          }}
          onExit={stopPresenting}
          extra={motion.presentButtons}
        />
      )}

      {linkFor && engine && (
        <LinkDialog
          link={(engine.elements().find((e) => e.id === linkFor)?.link as string | null | undefined) ?? null}
          onSave={(link) => {
            engine.setStyle([linkFor], { link });
            setLinkFor(null);
          }}
          onClose={() => setLinkFor(null)}
        />
      )}

      {linkPreview !== null && <LinkPreview link={linkPreview} onClose={closeLinkPreview} />}

      {exportOpen && engine && <ExportDialog engine={engine} title={title.trim() || "Sem título"} slideOrder={slideOrder} onClose={closeExport} />}
      {callNotice && <CallNotice onJoin={() => void callRef.current?.join()} onClose={() => setCallNotice(false)} />}
      {shareOpen && sceneId && <ShareDialog sceneId={sceneId} title={title.trim() || "Sem título"} canEdit={canEdit} viewer={me?.user.role === "viewer"} onClose={() => setShareOpen(false)} />}
      <input
        ref={fileRef}
        type="file"
        accept=".draw,.excalidraw,.json,.drawio,.xml,.png,.svg,.puml,.plantuml,.pu,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void openScene(readSceneFile(file));
        }}
      />
      <Dialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title="Limpar o desenho?"
        description="Todos os elementos saem do desenho. Dá para desfazer com Ctrl+Z."
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setClearOpen(false)}>
              Cancelar
            </Button>
            <Button size="sm" variant="destructive" onClick={clearScene}>
              <span className="text-destructive-ink">Limpar o desenho</span>
            </Button>
          </>
        }
      />
      {formatsOpen && (
        <FormatDialog
          title="Exportar para outro formato"
          name={title}
          formats={OTHER_FORMATS}
          onPick={(format) => (format === "excalidraw" ? saveFile("excalidraw") : format === "drawio" || format === "vsdx" ? void exportAs(format) : undefined)}
          onClose={() => setFormatsOpen(false)}
        />
      )}
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      {ai && canEdit && engine && <AiDialog open={aiOpen} engine={engine} onCode={insertAiCode} onEdit={insertAiCode} hasUnappliedEdit={aiWouldReplaceEdit} onClose={() => setAiOpen(false)} />}
    </div>
  );
};

/** A collaborator's shared screen, in a window that can be enlarged. */
const ScreenView = ({ stream, name }: { stream: MediaStream; name: string }) => {
  const ref = useRef<HTMLVideoElement>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return (
    <div className={cn("fixed bottom-3.5 right-3.5 z-[35] rounded-xl border border-border bg-card p-1.5 shadow-lg", big ? "w-[min(1100px,calc(100vw-28px))]" : "w-[min(360px,calc(100vw-28px))]")}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-xs">Tela de {name}</span>
        <span className="flex-1" />
        <IconButton label={big ? "Reduzir" : "Ampliar"} onClick={() => setBig(!big)} className="size-6">
          {big ? "–" : "+"}
        </IconButton>
      </div>
      <video ref={ref} autoPlay playsInline muted className="block w-full rounded-md bg-black" />
    </div>
  );
};


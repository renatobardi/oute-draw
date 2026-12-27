// Estilos do time (#24, #462) e presets de IA: todo membro vê; só admin edita (o servidor responde 403 aos outros).
// O workspace tem uma lista de estilos, um deles o padrão; o desenho escolhe o seu no painel Estilo do diagrama.
import { Palette, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { ApiError, api, type AiPresets, type Me, type TeamStyleEntry, type TeamStylesView } from "../../api";
import { OUTE_STYLE, ROLES, applyTeamStyle, type TeamStyle as Style } from "../../dsl";
import { Badge, Button, Card, Icon, Input, Label, Select, Skeleton, Textarea } from "../../ui/components";
import { ConfirmDialog } from "./dialogs";

const OPTIONS: { key: "color" | "finish" | "font" | "connector" | "text"; label: string; values: [string, string][] }[] = [
  { key: "color", label: "Cor", values: [["pastel", "Pastel"], ["strong", "Forte"], ["outline", "Contorno"]] },
  { key: "finish", label: "Acabamento", values: [["clean", "Limpo"], ["sketch", "Esboço"]] },
  { key: "font", label: "Tipo", values: [["inter", "Inter"], ["mono", "Mono"], ["handwritten", "Manuscrita"]] },
  { key: "connector", label: "Conector", values: [["elbow", "Cotovelo"], ["straight", "Reto"], ["arc", "Arco"]] },
  { key: "text", label: "Texto", values: [["s", "P"], ["m", "M"], ["l", "G"]] },
];

const GONE = "Este estilo não existe mais: outra pessoa o excluiu. A lista foi atualizada.";

/** `style`: o pedido é sobre um estilo da lista; 404 ali é estilo já excluído (nos presets, 404 não tem esse sentido). */
const failure = (e: unknown, fallback: string, style = false) =>
  style && e instanceof ApiError && e.status === 404
    ? GONE
    : e instanceof ApiError && e.status === 403
    ? "Só quem é admin pode alterar."
    : e instanceof ApiError && e.status === 409
      ? e.message.includes("default")
        ? "O estilo padrão não se exclui. Torne outro estilo o padrão antes."
        : "Já existe um estilo com esse nome."
      : e instanceof ApiError && e.status === 422
        ? "A lista está cheia. Exclua um estilo antes de criar outro."
        : e instanceof ApiError && e.status === 400
          ? `Não foi salvo: ${e.message}`
          : fallback;

/** `new`: o estilo que ainda não foi salvo; senão, o id do estilo da lista. */
type Pick = "new" | string;

const Dots = ({ style }: { style: Style }) => (
  <span className="flex gap-0.5" aria-hidden="true">
    {ROLES.map((r) => (
      <span key={r} className="size-2.5 rounded-full" style={{ background: style.palette[r].stroke }} />
    ))}
  </span>
);

const drawings = (n: number) => (n === 1 ? "1 desenho" : `${n} desenhos`);

export const TeamStyle = ({ me }: { me: Me | null }) => {
  const admin = me?.user.role === "admin";
  const [list, setList] = useState<TeamStylesView | null>(null);
  const [pick, setPick] = useState<Pick>("");
  const [style, setStyle] = useState<Style | null>(null);
  const [presets, setPresets] = useState<AiPresets | null>(null);
  const [defaultStyle, setDefaultStyle] = useState<Style | null>(null);
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [msg, setMsg] = useState<{ part: "style" | "presets"; text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api.teamStyles(), api.teamStyle()])
      .then(([styles, v]) => {
        setList(styles);
        const first = styles.styles.find((s) => s.default) ?? styles.styles[0];
        if (first) {
          setPick(first.id);
          setStyle(first.style);
        }
        setDefaultStyle(styles.default);
        setPresets(v.presets);
      })
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p role="alert" className="text-destructive">Não foi possível carregar o estilo do time.</p>;
  if (!list || !style || !presets || !defaultStyle) return <Skeleton className="h-40" />;

  const current: TeamStyleEntry | undefined = list.styles.find((s) => s.id === pick);
  const full = list.styles.length >= list.max;

  const open = (entry: TeamStyleEntry) => {
    setPick(entry.id);
    setStyle(entry.style);
    setMsg(null);
  };
  /** A lista que o servidor devolveu; o padrão dela é o que vale para o desenho novo neste navegador. */
  const take = (v: TeamStylesView, keep: string) => {
    setList(v);
    const def = v.styles.find((s) => s.default);
    if (def) applyTeamStyle(def.style);
    const entry = v.styles.find((s) => s.id === keep) ?? def ?? v.styles[0];
    if (entry) open(entry);
  };

  /** 404 ao salvar, tornar padrão ou excluir: outra pessoa já excluiu o estilo. Relê a lista, para a tela não repetir o erro. */
  const refreshIfGone = async (e: unknown) => {
    if (!(e instanceof ApiError) || e.status !== 404) return;
    try {
      take(await api.teamStyles(), "");
    } catch {
      // A mensagem já diz que o estilo saiu; a lista volta no próximo carregamento.
    }
  };

  const startNew = () => {
    setPick("new");
    setStyle({ ...defaultStyle, name: "" });
    setMsg(null);
  };

  const saveStyle = async () => {
    setBusy(true);
    setMsg(null);
    try {
      if (pick === "new") {
        const before = new Set(list.styles.map((s) => s.id));
        const v = await api.createTeamStyle(style);
        const made = v.styles.find((s) => !before.has(s.id));
        take(v, made?.id ?? "");
        setMsg({ part: "style", text: "Estilo criado. Escolha-o no painel Estilo do diagrama de cada desenho.", ok: true });
      } else {
        take(await api.updateTeamStyle(pick, style), pick);
        setMsg({ part: "style", text: current?.default ? "Estilo salvo. Os desenhos novos já usam." : "Estilo salvo.", ok: true });
      }
    } catch (e) {
      await refreshIfGone(e);
      setMsg({ part: "style", text: failure(e, "Não foi possível salvar. Tente de novo.", true), ok: false });
    }
    setBusy(false);
  };

  const makeDefault = async () => {
    setBusy(true);
    setMsg(null);
    try {
      take(await api.setDefaultTeamStyle(pick), pick);
      setMsg({ part: "style", text: "Este é o estilo padrão. Os desenhos que não escolheram um estilo passam a segui-lo.", ok: true });
    } catch (e) {
      await refreshIfGone(e);
      setMsg({ part: "style", text: failure(e, "Não foi possível mudar o padrão. Tente de novo.", true), ok: false });
    }
    setBusy(false);
  };

  const remove = async () => {
    setRemoving(false);
    setBusy(true);
    setMsg(null);
    try {
      const v = await api.deleteTeamStyle(pick);
      take(v, "");
      const n = v.released ?? 0;
      setMsg({ part: "style", text: n ? `Estilo excluído. ${drawings(n)} que o usava${n === 1 ? "" : "m"} voltou a seguir o padrão; o conteúdo não mudou.` : "Estilo excluído.", ok: true });
    } catch (e) {
      await refreshIfGone(e);
      setMsg({ part: "style", text: failure(e, "Não foi possível excluir. Tente de novo.", true), ok: false });
    }
    setBusy(false);
  };

  const savePresets = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const v = await api.saveAiPresets(presets);
      setPresets(v.presets);
      setMsg({ part: "presets", text: "Presets salvos. Valem na próxima chamada da IA.", ok: true });
    } catch (e) {
      setMsg({ part: "presets", text: failure(e, "Não foi possível salvar. Tente de novo."), ok: false });
    }
    setBusy(false);
  };

  const note = (part: "style" | "presets") =>
    msg?.part === part && (
      <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-muted-foreground" : "text-destructive"}>
        {msg.text}
      </p>
    );

  return (
    <>
      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <Icon icon={Palette} />
          <h2 className="text-base font-semibold">Estilos do time</h2>
        </div>
        <p className="text-muted-foreground">
          Cada estilo tem uma paleta e os padrões de forma, conector e texto. O estilo padrão vale para todo desenho novo e toda geração por IA; cada desenho pode escolher outro no painel Estilo do diagrama.
          {!admin && " Só quem é admin edita."}
        </p>
        <ul aria-label="Estilos do time" className="flex flex-col gap-1.5">
          {list.styles.map((entry) => (
            <li key={entry.id}>
              <Button
                type="button"
                variant="outline"
                aria-pressed={pick === entry.id}
                onClick={() => open(entry)}
                className={`h-auto w-full flex-wrap justify-start gap-2 px-3 py-2 text-left ${pick === entry.id ? "border-primary bg-accent" : ""}`}
              >
                <Dots style={entry.style} />
                {/* O Button não quebra linha (whitespace-nowrap): sem isto um nome de 50 caracteres alarga a página em 390 px. */}
                <span className="min-w-[7rem] flex-1 whitespace-normal font-medium [overflow-wrap:anywhere]">{entry.name}</span>
                {entry.default && <Badge variant="secondary">Padrão</Badge>}
                <span className="text-xs text-muted-foreground">{entry.scenes ? drawings(entry.scenes) : "nenhum desenho"}</span>
              </Button>
            </li>
          ))}
        </ul>
        {admin && (
          <div>
            <Button variant="outline" size="sm" disabled={busy || full || pick === "new"} onClick={startNew}>
              <Icon icon={Plus} /> Novo estilo
            </Button>
            {full && <span className="ml-2 text-xs text-muted-foreground">A lista tem o máximo de {list.max} estilos.</span>}
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <h2 className="text-base font-semibold [overflow-wrap:anywhere]">{pick === "new" ? "Novo estilo" : `Editar: ${current?.name ?? ""}`}</h2>
        <fieldset disabled={!admin || busy} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-style-name">Nome do estilo</Label>
            <Input id="team-style-name" maxLength={60} value={style.name} onChange={(e) => setStyle({ ...style, name: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            {ROLES.map((role) => {
              const c = style.palette[role];
              const set = (patch: Partial<typeof c>) => setStyle({ ...style, palette: { ...style.palette, [role]: { ...c, ...patch } } });
              return (
                <div key={role} className="flex flex-wrap items-center gap-2">
                  <Input aria-label={`Nome da cor do papel ${OUTE_STYLE.palette[role].name}`} className="!w-40" maxLength={30} value={c.name} onChange={(e) => set({ name: e.target.value })} />
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    Traço
                    <input type="color" aria-label={`Traço de ${c.name}`} value={c.stroke} onChange={(e) => set({ stroke: e.target.value })} className="h-8 w-10 rounded border border-border bg-transparent" />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    Suave
                    <input type="color" aria-label={`Suave de ${c.name}`} value={c.soft} onChange={(e) => set({ soft: e.target.value })} className="h-8 w-10 rounded border border-border bg-transparent" />
                  </label>
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {OPTIONS.map((o) => (
              <div key={o.key} className="flex flex-col gap-1.5">
                <Label htmlFor={`team-${o.key}`}>{o.label}</Label>
                <Select id={`team-${o.key}`} value={style[o.key]} onChange={(e) => setStyle({ ...style, [o.key]: e.target.value } as Style)}>
                  {o.values.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              </div>
            ))}
          </div>
        </fieldset>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void saveStyle()}>{pick === "new" ? "Criar estilo" : "Salvar estilo"}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setStyle({ ...defaultStyle, name: style.name })}>Voltar ao Padrão do Draw</Button>
            {current && !current.default && (
              <Button variant="outline" disabled={busy} onClick={() => void makeDefault()}>Tornar padrão</Button>
            )}
            {current && !current.default && (
              <Button variant="outline" disabled={busy} onClick={() => setRemoving(true)}>
                <Icon icon={Trash2} /> Excluir estilo
              </Button>
            )}
          </div>
        )}
        {note("style")}
      </Card>

      {removing && current && (
        <ConfirmDialog
          title={`Excluir o estilo “${current.name}”?`}
          description={
            current.scenes
              ? `${drawings(current.scenes)} usa${current.scenes === 1 ? "" : "m"} este estilo e vai voltar a seguir o estilo padrão. As cores já pintadas nos desenhos não mudam. Não se desfaz.`
              : "Nenhum desenho usa este estilo. Não se desfaz."
          }
          confirm="Excluir estilo"
          onConfirm={() => void remove()}
          onClose={() => setRemoving(false)}
        />
      )}

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <Icon icon={Sparkles} />
          <h2 className="text-base font-semibold">Presets de IA</h2>
        </div>
        <p className="text-muted-foreground">
          Regras, desenhos-modelo e referências que entram no pedido de toda chamada da IA (texto para diagrama e edição). Não coloque segredos aqui: o texto vai ao provedor.
        </p>
        <fieldset disabled={!admin || busy} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="preset-rules">Regras do time</Label>
            <Textarea id="preset-rules" rows={4} maxLength={2000} value={presets.rules} onChange={(e) => setPresets({ ...presets, rules: e.target.value })} />
          </div>
          <h3 className="text-sm font-medium">Desenhos-modelo (código)</h3>
          {presets.examples.map((ex, i) => (
            <div key={i} className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
              <div className="flex gap-2">
                <Input aria-label={`Título do modelo ${i + 1}`} maxLength={60} value={ex.title} onChange={(e) => setPresets({ ...presets, examples: presets.examples.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                <Button variant="outline" size="sm" aria-label={`Remover o modelo ${i + 1}`} onClick={() => setPresets({ ...presets, examples: presets.examples.filter((_, j) => j !== i) })}>
                  <Icon icon={Trash2} />
                </Button>
              </div>
              <Textarea aria-label={`Código do modelo ${i + 1}`} rows={5} maxLength={2000} spellCheck={false} className="font-mono text-xs" value={ex.code} onChange={(e) => setPresets({ ...presets, examples: presets.examples.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)) })} />
            </div>
          ))}
          {presets.examples.length < 5 && (
            <Button variant="outline" size="sm" className="w-fit" onClick={() => setPresets({ ...presets, examples: [...presets.examples, { title: "", code: "" }] })}>
              <Icon icon={Plus} /> Adicionar modelo
            </Button>
          )}
          <h3 className="text-sm font-medium">Referências</h3>
          {presets.references.map((ref, i) => (
            <div key={i} className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
              <div className="flex gap-2">
                <Input aria-label={`Título da referência ${i + 1}`} maxLength={60} value={ref.title} onChange={(e) => setPresets({ ...presets, references: presets.references.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                <Button variant="outline" size="sm" aria-label={`Remover a referência ${i + 1}`} onClick={() => setPresets({ ...presets, references: presets.references.filter((_, j) => j !== i) })}>
                  <Icon icon={Trash2} />
                </Button>
              </div>
              <Textarea aria-label={`Texto da referência ${i + 1}`} rows={3} maxLength={500} value={ref.text} onChange={(e) => setPresets({ ...presets, references: presets.references.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
            </div>
          ))}
          {presets.references.length < 10 && (
            <Button variant="outline" size="sm" className="w-fit" onClick={() => setPresets({ ...presets, references: [...presets.references, { title: "", text: "" }] })}>
              <Icon icon={Plus} /> Adicionar referência
            </Button>
          )}
        </fieldset>
        {admin && (
          <div>
            <Button disabled={busy} onClick={() => void savePresets()}>Salvar presets</Button>
          </div>
        )}
        {note("presets")}
      </Card>
    </>
  );
};

// Estilo do time e presets de IA (#24): todo membro vê; só admin edita (o servidor responde 403 aos outros).
import { Palette, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { ApiError, api, type AiPresets, type Me, type TeamStyleView } from "../../api";
import { OUTE_STYLE, ROLES, applyTeamStyle, type TeamStyle as Style } from "../../dsl";
import { Button, Card, Icon, Input, Label, Select, Skeleton, Textarea } from "../../ui/components";

const OPTIONS: { key: "color" | "finish" | "font" | "connector" | "text"; label: string; values: [string, string][] }[] = [
  { key: "color", label: "Cor", values: [["pastel", "Pastel"], ["strong", "Forte"], ["outline", "Contorno"]] },
  { key: "finish", label: "Acabamento", values: [["clean", "Limpo"], ["sketch", "Esboço"]] },
  { key: "font", label: "Tipo", values: [["inter", "Inter"], ["mono", "Mono"], ["handwritten", "Manuscrita"]] },
  { key: "connector", label: "Conector", values: [["elbow", "Cotovelo"], ["straight", "Reto"], ["arc", "Arco"]] },
  { key: "text", label: "Texto", values: [["s", "P"], ["m", "M"], ["l", "G"]] },
];

const failure = (e: unknown, fallback: string) => (e instanceof ApiError && e.status === 403 ? "Só quem é admin pode alterar." : e instanceof ApiError && e.status === 400 ? `Não foi salvo: ${e.message}` : fallback);

export const TeamStyle = ({ me }: { me: Me | null }) => {
  const admin = me?.user.role === "admin";
  const [view, setView] = useState<TeamStyleView | null>(null);
  const [style, setStyle] = useState<Style | null>(null);
  const [presets, setPresets] = useState<AiPresets | null>(null);
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState<{ part: "style" | "presets"; text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .teamStyle()
      .then((v) => {
        setView(v);
        setStyle(v.style);
        setPresets(v.presets);
      })
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p role="alert" className="text-destructive">Não foi possível carregar o estilo do time.</p>;
  if (!view || !style || !presets) return <Skeleton className="h-40" />;

  const saveStyle = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const v = await api.saveTeamStyle(style);
      setView(v);
      setStyle(v.style);
      applyTeamStyle(v.style);
      setMsg({ part: "style", text: "Estilo do time salvo. Os desenhos novos já usam.", ok: true });
    } catch (e) {
      setMsg({ part: "style", text: failure(e, "Não foi possível salvar. Tente de novo."), ok: false });
    }
    setBusy(false);
  };

  const savePresets = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const v = await api.saveAiPresets(presets);
      setView(v);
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
          <h2 className="text-base font-semibold">Estilo do time</h2>
        </div>
        <p className="text-muted-foreground">
          A paleta e os padrões que todo desenho novo e toda geração por IA usam. Cada desenho pode trocar para o “Padrão do Draw” no painel Estilo do diagrama.
          {!admin && " Só quem é admin edita."}
        </p>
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
            <Button disabled={busy} onClick={() => void saveStyle()}>Salvar estilo</Button>
            <Button variant="outline" disabled={busy} onClick={() => setStyle(view.default)}>Voltar ao Padrão do Draw</Button>
          </div>
        )}
        {note("style")}
      </Card>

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

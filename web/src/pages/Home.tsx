import { useEffect, useState, type CSSProperties } from "react";
import { Blocks, Code, History, Image, Library, Link, Moon, Network, MessageSquare, Phone, Presentation, Sparkles, Sun, Users } from "lucide-react";

import { Icon, Logo, Sakura } from "../ui/components";
import { getPreferredTheme, setTheme, type Theme } from "../ui/theme";

// Public home (no session). Copy and structure follow docs/design/draw-v1 (mockup/Main.dc.html).
// The diagrams below are drawn with plain elements of this app: they are not captures of
// the editor and not images from the database.

const chip = (bg: string, fg: string) => ({ background: bg, color: fg }) as CSSProperties;

const features = [
  { icon: Users, tag: "Colaboração", title: "Edição ao vivo", text: "Cursores, seleção e edição em tempo real. Reconecta e ressincroniza sozinho; o servidor faz merge por elemento." },
  { icon: Link, tag: "Compartilhar", title: "Links com senha e validade", text: "Leitura ou edição, senha opcional, validade e revogação. Também link de apresentação e incorporação." },
  { icon: MessageSquare, tag: "Conversa", title: "Comentários no canvas", text: "Pinos sobre o desenho, conversas com respostas, resolver e reabrir, tudo atualizando ao vivo." },
  { icon: History, tag: "Histórico", title: "Versões nomeadas", text: "Pontos automáticos e versões nomeadas, com prévia e restauração que também pode ser desfeita." },
  { icon: Presentation, tag: "Apresentar", title: "Slides a partir do quadro", text: "Marque áreas do quadro como slides: ordene, apresente em tela cheia com laser e exporte PDF ou PPTX." },
  { icon: Phone, tag: "Chamada", title: "Voz e tela no quadro", text: "Chamada ponto a ponto entre quem está no desenho, sem abrir outro app." },
  { icon: Code, tag: "Código", title: "Diagrama como código", text: "Escreva nós, grupos e conexões; o layout sai sozinho e o desenho continua editável à mão." },
  { icon: Sparkles, tag: "IA", title: "Texto para diagrama", text: "Descreva e a IA desenha com a sua chave da Claude API. Mermaid funciona sempre." },
  { icon: Library, tag: "Biblioteca", title: "Formas, ícones e modelos", text: "Biblioteca do time salva no servidor. Importa e exporta arquivos de outros quadros, com imagens." },
];

type Finish = "forte" | "contorno" | "esboco";

const examples: { title: string; meta: string; finish: Finish; dark?: boolean }[] = [
  { title: "Arquitetura em cor forte", meta: "cor forte · modo escuro · cotovelo", finish: "forte", dark: true },
  { title: "Arquitetura em contorno", meta: "contorno · mono · arco", finish: "contorno" },
  { title: "Arquitetura em esboço", meta: "pastel · esboço · manuscrita", finish: "esboco" },
];

// Nodes of the sample architecture, positioned on a 1100 × 620 virtual canvas.
const nodes = [
  { id: "nav", label: "Navegador", x: 120, y: 160, role: "external" },
  { id: "nginx", label: "nginx", x: 360, y: 300, role: "service" },
  { id: "proxy", label: "oauth2-proxy", x: 600, y: 300, role: "security" },
  { id: "app", label: "oute-draw", x: 840, y: 300, role: "service" },
  { id: "db", label: "Postgres", x: 840, y: 470, role: "data" },
] as const;
const links: [string, string][] = [["nav", "nginx"], ["nginx", "proxy"], ["proxy", "app"], ["app", "db"]];

const roleColor: Record<string, string> = { external: "var(--role-external)", service: "var(--role-service)", security: "var(--role-security)", data: "var(--role-data)" };

/**
 * A sample diagram: a 1100 × 620 canvas scaled to fit its parent, which must be
 * relative and overflow hidden. Scale is the only thing that changes between uses;
 * `dark` switches the tokens (the `.dark` class), it sets no colors of its own.
 */
function SampleDiagram({ finish, scale, dark = false }: { finish: Finish; scale: number; dark?: boolean }) {
  const center = (n: (typeof nodes)[number]) => ({ x: n.x + 56, y: n.y + 22 });
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  return (
    <div className={`absolute left-1/2 top-0 h-[620px] w-[1100px] origin-top bg-background text-foreground${dark ? " dark" : ""}`} style={{ transform: `translateX(-50%) scale(${scale})` }} aria-hidden="true">
      <svg className="absolute inset-0 size-full" viewBox="0 0 1100 620">
        {links.map(([a, b]) => {
          const p = center(byId[a]);
          const q = center(byId[b]);
          return <line key={a + b} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="currentColor" strokeOpacity={0.5} strokeWidth={2} strokeDasharray={finish === "esboco" ? "6 4" : undefined} />;
        })}
      </svg>
      {nodes.map((n) => {
        const color = roleColor[n.role];
        const filled = finish === "forte";
        return (
          <div key={n.id} className="absolute w-[112px] rounded-xl px-2 py-2 text-center text-[26px] font-medium leading-tight" style={{ left: n.x, top: n.y, background: filled ? color : finish === "contorno" ? "transparent" : `color-mix(in oklab, ${color} 12%, var(--background))`, border: `2px ${finish === "contorno" ? "dashed" : "solid"} ${color}`, color: filled ? "var(--background)" : "currentColor" }}>
            {n.label}
          </div>
        );
      })}
    </div>
  );
}

/** The hero's sample diagram: a card with a header bar and a live-presence strip. */
function HeroPreview() {
  return (
    <div className="w-full overflow-hidden rounded-2xl bg-card text-left shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground)_10%,transparent),0_24px_48px_-24px_color-mix(in_oklab,var(--foreground)_18%,transparent)]">
      <div className="flex h-12 items-center gap-2.5 border-b border-border/60 px-4 text-[13px]">
        <Sakura className="size-5" />
        <span className="font-semibold">Arquitetura oute-server</span>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-secondary-foreground">Sincronizado</span>
        <div className="flex-1" />
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">ao vivo · 3 pessoas</span>
      </div>
      <div className="relative h-[360px] overflow-hidden bg-background">
        <SampleDiagram finish="contorno" scale={0.6} />
      </div>
    </div>
  );
}

export function Home() {
  const [theme, updateTheme] = useState<Theme>(getPreferredTheme);
  useEffect(() => setTheme(theme), [theme]);
  const dark = theme === "dark";
  return (
    <div className="ui-theme min-h-dvh bg-background font-sans text-[14px] text-foreground">
      <header className="border-b border-border/50">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center gap-4 px-6">
          <Logo className="gap-2.5 text-[17px]" />
          <div className="flex-1" />
          <ThemeToggle dark={dark} onToggle={() => updateTheme(dark ? "light" : "dark")} />
          <a href="/login" className="no-underline inline-flex h-8 items-center rounded-4xl bg-primary px-3.5 font-medium text-primary-foreground hover:opacity-80">
            Entrar
          </a>
        </div>
      </header>

      <section className="mx-auto flex max-w-[1120px] flex-col items-center gap-[22px] px-6 pb-18 pt-22 text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium">
          <Icon icon={Sparkles} />
          Pense junto. Mostre pronto.
        </span>
        <h1 className="max-w-[900px] text-[44px] font-semibold leading-[1.04] tracking-[-0.04em] sm:text-[64px]">
          <span className="text-muted-foreground">Desenhe, discuta e apresente</span>
          <br />
          <span>no mesmo quadro.</span>
        </h1>
        <p className="max-w-[680px] text-[16px] leading-[1.9] text-muted-foreground">
          <Chip label="Diagramas" icon={Network} style={chip("var(--role-service-soft)", "var(--role-service)")} />,{" "}
          <Chip label="comentários" icon={MessageSquare} style={chip("var(--role-messaging-soft)", "var(--role-messaging)")} /> ,{" "}
          <Chip label="versões" icon={History} style={chip("var(--role-data-soft)", "var(--role-data)")} /> e{" "}
          <Chip label="apresentações" icon={Presentation} style={chip("var(--role-highlight-soft)", "var(--role-highlight)")} />
          <br className="hidden sm:inline" /> com o time ao vivo, no seu servidor e sem cobrança por pessoa.
        </p>
        <div className="mt-1 flex flex-wrap justify-center gap-2.5">
          <a href="/login" className="no-underline inline-flex h-10 items-center gap-2 rounded-4xl bg-primary px-[18px] font-medium text-primary-foreground hover:opacity-80">
            Entrar com Google
          </a>
          <a href="#recursos" className="no-underline text-foreground inline-flex h-10 items-center rounded-4xl border border-border bg-input/30 px-[18px] font-medium hover:bg-input/50">
            Ver recursos
          </a>
        </div>
        <div className="mt-10 w-full">
          <HeroPreview />
        </div>
      </section>

      <section className="border-t border-border/50">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-7 px-6 py-18">
          <SectionHead badge="Exemplos" icon={Image} muted="Um diagrama," strong="três acabamentos." lead="O mesmo código com estilos diferentes. Escolha por diagrama ou defina o padrão do time." />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
            {examples.map((x) => (
              <figure key={x.title} className="overflow-hidden rounded-2xl bg-card shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground)_10%,transparent)]">
                <div className="relative h-[210px] overflow-hidden">
                  <SampleDiagram finish={x.finish} scale={0.3} dark={x.dark} />
                </div>
                <figcaption className="flex flex-col gap-1.5 border-t border-border/60 px-4 py-3.5">
                  <span className="font-medium">{x.title}</span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{x.meta}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      <section id="recursos" className="border-t border-border/50">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-7 px-6 py-18">
          <SectionHead badge="Recursos" icon={Blocks} muted="Tudo para pensar em grupo," strong="rodando no seu servidor." />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-px overflow-hidden rounded-2xl border border-border bg-border">
            {features.map((f) => (
              <div key={f.title} className="flex flex-col gap-3 bg-background p-6">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 items-center justify-center rounded-[10px] bg-muted">
                    <Icon icon={f.icon} />
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{f.tag}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <h3 className="text-base font-medium tracking-[-0.025em]">{f.title}</h3>
                  <p className="text-[13px] leading-normal text-muted-foreground">{f.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-border/50">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-3 px-6 py-6 text-xs text-muted-foreground">
          <span>Draw · auto-hospedado</span>
          <div className="flex-1" />
          <a href="/login" className="no-underline text-muted-foreground hover:text-foreground">
            Entrar
          </a>
        </div>
      </footer>
    </div>
  );
}

function Chip({ label, icon, style }: { label: string; icon: typeof Network; style: CSSProperties }) {
  return (
    <span className="mx-px inline-flex items-center gap-1.5 whitespace-nowrap rounded-full py-px pl-[7px] pr-[9px] align-[1px] text-[15px] font-medium" style={style}>
      <Icon icon={icon} className="size-3.5" />
      {label}
    </span>
  );
}

function SectionHead({ badge, icon, muted, strong, lead }: { badge: string; icon: typeof Image; muted: string; strong: string; lead?: string }) {
  return (
    <div className="flex flex-col items-center gap-3.5 text-center">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium">
        <Icon icon={icon} />
        {badge}
      </span>
      <h2 className="text-[32px] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[40px]">
        <span className="text-muted-foreground">{muted}</span> <span>{strong}</span>
      </h2>
      {lead && <p className="max-w-[560px] text-[15px] text-muted-foreground">{lead}</p>}
    </div>
  );
}

function ThemeToggle({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-label="Alternar tema" onClick={onToggle} className="flex size-8 items-center justify-center rounded-4xl hover:bg-accent">
      <Icon icon={dark ? Sun : Moon} />
    </button>
  );
}

export default Home;

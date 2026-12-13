import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Blocks, History, Library, Link, Moon, Network, MessageSquare, Phone, Presentation, Sparkles, Sun, Users } from "lucide-react";

import { navigate } from "../nav";
import { Badge, Button, Card, Icon, Logo, Sakura } from "../ui/components";
import { getPreferredTheme, setTheme, type Theme } from "../ui/theme";

// Public home (no session). Copy and structure follow docs/design/draw-v1 (mockup/Main.dc.html).
// Only what the main branch already ships is announced here: the features of issues
// #16, #17, #18 and #24 (code language, tech icons, diagram styles, team AI presets) are
// left out, and so is the "three finishes" examples section that depended on #18.
// The diagram below is drawn with plain elements of this app: it is not a capture of the
// editor and not an image from the database.

const chip = (bg: string, fg: string) => ({ background: bg, color: fg }) as CSSProperties;

const features = [
  { icon: Users, tag: "Colaboração", title: "Edição em tempo real", text: "Quem está no mesmo desenho vê as mudanças do servidor na hora, elemento por elemento." },
  { icon: Link, tag: "Compartilhar", title: "Links com senha e validade", text: "Leitura ou edição, senha opcional, validade e revogação. Código de incorporação para a página." },
  { icon: MessageSquare, tag: "Conversa", title: "Comentários no canvas", text: "Pinos sobre o desenho, conversas com respostas, resolver e reabrir." },
  { icon: History, tag: "Histórico", title: "Versões nomeadas", text: "Pontos automáticos e versões nomeadas, com prévia e restauração." },
  { icon: Presentation, tag: "Apresentar", title: "Slides a partir do quadro", text: "Marque áreas do quadro como slides: ordene, apresente em tela cheia com laser e exporte PDF ou PPTX." },
  { icon: Phone, tag: "Chamada", title: "Voz no quadro", text: "Chamada entre quem está no desenho, sem abrir outro app." },
  { icon: Sparkles, tag: "IA", title: "Texto para diagrama", text: "Descreva e a IA desenha com a sua chave da Claude API." },
  { icon: Library, tag: "Biblioteca", title: "Biblioteca do time", text: "Biblioteca salva no servidor. Importa arquivos de outros quadros, com imagens." },
];

// Nodes of the sample architecture, positioned on a 1100 × 620 virtual canvas.
// Each node is NODE_W wide so that the longest label ("oauth2-proxy") fits on one line.
const NODE_W = 184;
const nodes = [
  { id: "nav", label: "Navegador", x: 100, y: 160, role: "external" },
  { id: "nginx", label: "nginx", x: 340, y: 300, role: "service" },
  { id: "proxy", label: "oauth2-proxy", x: 580, y: 300, role: "security" },
  { id: "app", label: "oute-draw", x: 820, y: 300, role: "service" },
  { id: "db", label: "Postgres", x: 820, y: 470, role: "data" },
] as const;
// Horizontal extent of the nodes (x 100 to 1004): the diagram is centred on it.
const CONTENT_W = 904;
const MAX_SCALE = 0.6;
const links: [string, string][] = [["nav", "nginx"], ["nginx", "proxy"], ["proxy", "app"], ["app", "db"]];

const roleColor: Record<string, string> = { external: "var(--role-external)", service: "var(--role-service)", security: "var(--role-security)", data: "var(--role-data)" };

/**
 * The sample diagram: a 1100 × 620 canvas scaled to fit its parent, which must be
 * relative and overflow hidden. It uses the default look (soft fill, solid border).
 */
function SampleDiagram({ scale }: { scale: number }) {
  const center = (n: (typeof nodes)[number]) => ({ x: n.x + NODE_W / 2, y: n.y + 26 });
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  return (
    <div className="absolute left-1/2 top-0 h-[620px] w-[1100px] origin-top bg-background text-foreground" style={{ transform: `translateX(-50%) scale(${scale})` }} aria-hidden="true">
      <svg className="absolute inset-0 size-full" viewBox="0 0 1100 620">
        {links.map(([a, b]) => {
          const p = center(byId[a]);
          const q = center(byId[b]);
          return <line key={a + b} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="currentColor" strokeOpacity={0.5} strokeWidth={2} />;
        })}
      </svg>
      {nodes.map((n) => {
        const color = roleColor[n.role];
        return (
          <div key={n.id} className="absolute whitespace-nowrap rounded-xl px-2 py-2 text-center text-[26px] font-medium leading-tight" style={{ left: n.x, top: n.y, width: NODE_W, background: `color-mix(in oklab, ${color} 12%, var(--background))`, border: `2px solid ${color}`, color: "currentColor" }}>
            {n.label}
          </div>
        );
      })}
    </div>
  );
}

/** The hero's sample diagram: a card with a header bar and a live-presence strip. */
function HeroPreview() {
  // Scale the diagram to the card's width, up to MAX_SCALE, so the whole diagram stays visible on narrow screens.
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(MAX_SCALE);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => setScale(Math.min(MAX_SCALE, (box.clientWidth - 24) / CONTENT_W));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return (
    <Card className="w-full overflow-hidden text-left shadow-[0_24px_48px_-24px_color-mix(in_oklab,var(--foreground)_18%,transparent)]">
      <div className="flex h-12 items-center gap-2.5 border-b border-border/60 px-4 text-[13px]">
        <Sakura className="size-5" />
        <span className="font-semibold">Arquitetura oute-server</span>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-secondary-foreground">Sincronizado</span>
        <div className="flex-1" />
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">ao vivo · 3 pessoas</span>
      </div>
      <div ref={boxRef} className="relative h-[360px] overflow-hidden bg-background">
        <SampleDiagram scale={scale} />
      </div>
    </Card>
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
          <Button size="sm" onClick={() => navigate("/login")}>
            Entrar
          </Button>
        </div>
      </header>

      <section className="mx-auto flex max-w-[1120px] flex-col items-center gap-[22px] px-6 pb-18 pt-22 text-center">
        <Badge variant="outline">
          <Icon icon={Sparkles} />
          Pense junto. Mostre pronto.
        </Badge>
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
          <br className="hidden sm:inline" /> com o time ao vivo, no seu servidor.
        </p>
        <div className="mt-1 flex flex-wrap justify-center gap-2.5">
          <Button className="h-10 px-[18px]" onClick={() => navigate("/login")}>
            Entrar com Google
          </Button>
          <Button variant="outline" className="h-10 px-[18px]" onClick={() => document.getElementById("recursos")?.scrollIntoView({ behavior: "smooth" })}>
            Ver recursos
          </Button>
        </div>
        <div className="mt-10 w-full">
          <HeroPreview />
        </div>
      </section>

      <section id="recursos" className="border-t border-border/50">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-7 px-6 py-18">
          <div className="flex flex-col items-center gap-3.5 text-center">
            <Badge variant="outline">
              <Icon icon={Blocks} />
              Recursos
            </Badge>
            <h2 className="text-[32px] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[40px]">
              <span className="text-muted-foreground">Tudo para pensar em grupo,</span> <span>rodando no seu servidor.</span>
            </h2>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] overflow-hidden rounded-2xl border border-border [&>*]:border-border [&>*:nth-child(3n)]:border-r-0 [&>*:nth-last-child(-n+3)]:border-b-0">
            {features.map((f) => (
              <div key={f.title} className="flex flex-col gap-3 border-b border-r border-border bg-background p-6">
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

// The sun/moon toggle is a square icon button: the size class wins over the Button's
// horizontal padding (`!`), or the padding squeezes the icon.
function ThemeToggle({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" aria-label="Alternar tema" onClick={onToggle} className="!size-8 !px-0">
      <Icon icon={dark ? Sun : Moon} />
    </Button>
  );
}

export default Home;

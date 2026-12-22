import { useEffect, useState, type CSSProperties } from "react";
import { Blocks, History, Images, Library, Link, Moon, Network, MessageSquare, Phone, Presentation, Sparkles, Sun, Users } from "lucide-react";

import editorDarkNarrow from "../assets/home/editor-escuro-estreito.webp";
import editorDark from "../assets/home/editor-escuro.webp";
import editorLightNarrow from "../assets/home/editor-claro-estreito.webp";
import editorLight from "../assets/home/editor-claro.webp";
import exampleOutline from "../assets/home/exemplo-contorno.webp";
import exampleStrong from "../assets/home/exemplo-cor-forte.webp";
import exampleSketch from "../assets/home/exemplo-esboco.webp";
import { navigate } from "../nav";
import { Badge, Button, Card, Icon, Logo } from "../ui/components";
import { getPreferredTheme, setTheme, type Theme } from "../ui/theme";
import { pageTitle } from "../ui/title";

// Public home (no session). Copy and structure follow docs/design/draw-v1 (mockup/Main.dc.html).
// The images are captures of this app running locally with test data; how to redo them is in
// ../assets/home/README.md.

const chip = (bg: string, fg: string) => ({ background: bg, color: fg }) as CSSProperties;

const features = [
  { icon: Users, tag: "Colaboração", title: "Edição em tempo real", text: "Quem está no mesmo desenho vê as mudanças do servidor na hora, elemento por elemento." },
  { icon: Link, tag: "Compartilhar", title: "Links com senha e validade", text: "Leitura ou edição, senha opcional, validade e revogação. Código de incorporação para a página." },
  { icon: MessageSquare, tag: "Conversa", title: "Comentários no desenho", text: "Pinos sobre o desenho, conversas com respostas, resolver e reabrir." },
  { icon: History, tag: "Histórico", title: "Versões nomeadas", text: "Pontos automáticos e versões nomeadas, com prévia e restauração." },
  { icon: Presentation, tag: "Apresentar", title: "Slides a partir do desenho", text: "Marque áreas do papel como slides: ordene, apresente em tela cheia com laser e exporte PDF ou PPTX." },
  { icon: Phone, tag: "Chamada", title: "Voz no desenho", text: "Chamada entre quem está no desenho, sem abrir outro app." },
  { icon: Sparkles, tag: "IA", title: "Texto para diagrama", text: "Descreva e a IA desenha, com a sua chave do OpenRouter, OpenAI, Anthropic ou outro provedor." },
  { icon: Library, tag: "Biblioteca", title: "Biblioteca do time", text: "Biblioteca salva no servidor. Importa arquivos de outros quadros, com imagens." },
];

const examples = [
  { image: exampleStrong, title: "Arquitetura em cor forte", meta: "cor forte · modo escuro · cotovelo" },
  { image: exampleOutline, title: "Arquitetura em contorno", meta: "contorno · mono · arco" },
  { image: exampleSketch, title: "Arquitetura em esboço", meta: "pastel · esboço · manuscrita" },
];

/** The hero's capture of the editor. Narrow screens get the capture taken at a phone's width. */
function HeroCapture({ dark }: { dark: boolean }) {
  return (
    <Card className="w-full overflow-hidden shadow-[0_24px_48px_-24px_color-mix(in_oklab,var(--foreground)_18%,transparent)]">
      <picture>
        <source media="(max-width: 639px)" srcSet={dark ? editorDarkNarrow : editorLightNarrow} width={780} height={1600} />
        <img src={dark ? editorDark : editorLight} width={2144} height={1340} alt="Editor do Draw com o diagrama da arquitetura de um servidor aberto" className="block h-auto w-full" />
      </picture>
    </Card>
  );
}

export function Home() {
  const [theme, updateTheme] = useState<Theme>(getPreferredTheme);
  useEffect(() => setTheme(theme), [theme]);
  useEffect(() => {
    document.title = pageTitle();
  }, []);
  const dark = theme === "dark";
  return (
    <div className="ui-theme min-h-dvh bg-background font-sans text-sm leading-normal text-foreground">
      <header className="border-b border-border/50">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center gap-4 px-6">
          <Logo className="gap-2.5" />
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
          <span>no mesmo lugar.</span>
        </h1>
        <p className="max-w-[680px] text-base leading-[1.9] text-muted-foreground">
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
          <HeroCapture dark={dark} />
        </div>
      </section>

      <section className="mx-auto flex max-w-[1120px] flex-col gap-7 px-6 pb-18">
        <div className="flex flex-col items-center gap-3.5 text-center">
          <Badge variant="outline">
            <Icon icon={Images} />
            Exemplos
          </Badge>
          <h2 className="text-[32px] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[40px]">
            <span className="text-muted-foreground">Um diagrama,</span> <span>três acabamentos.</span>
          </h2>
          <p className="max-w-[520px] leading-[1.6] text-muted-foreground">O mesmo código com estilos diferentes, escolhidos por diagrama.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {examples.map((e) => (
            <Card key={e.title} className="overflow-hidden">
              <img src={e.image} width={840} height={510} loading="lazy" alt={`${e.title}, desenhada no Draw`} className="block h-auto w-full border-b border-border/60" />
              <div className="flex flex-col gap-1.5 p-4">
                <h3 className="text-sm font-medium">{e.title}</h3>
                <p className="font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground">{e.meta}</p>
              </div>
            </Card>
          ))}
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
                  <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
                    <Icon icon={f.icon} />
                  </span>
                  <span className="font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground">{f.tag}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <h3 className="text-base font-medium tracking-[-0.025em]">{f.title}</h3>
                  <p className="text-sm leading-normal text-muted-foreground">{f.text}</p>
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
    <span className="mx-px inline-flex items-center gap-1.5 whitespace-nowrap rounded-full py-px pl-[7px] pr-[9px] align-[1px] text-sm font-medium" style={style}>
      <Icon icon={icon} className="size-3.5" />
      {label}
    </span>
  );
}

// The sun/moon toggle is a square icon button: the size class wins over the Button's
// horizontal padding (`!`), or the padding squeezes the icon.
function ThemeToggle({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={dark ? "Tema claro" : "Tema escuro"} title={dark ? "Tema claro" : "Tema escuro"} onClick={onToggle}>
      <Icon icon={dark ? Sun : Moon} />
    </Button>
  );
}

export default Home;

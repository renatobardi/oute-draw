import { useState } from "react";
import { ArrowRight, Bell, Check, ChevronDown, FilePlus2, Search, Sparkles } from "lucide-react";

import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Dialog, Icon, Input, Label, Logo, Sakura, Select, Separator, Skeleton, Switch, Textarea, Tooltip } from "./components";
import { getPreferredTheme, setTheme, type Theme } from "./theme";

const semanticColors = [
  ["Externo", "external"],
  ["Serviço", "service"],
  ["Segurança", "security"],
  ["Dados", "data"],
  ["Mensageria", "messaging"],
  ["Destaque", "highlight"],
] as const;

export function ComponentGallery() {
  const [theme, updateTheme] = useState<Theme>(getPreferredTheme);
  const [switchEnabled, setSwitchEnabled] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const toggleTheme = (next: boolean) => {
    const value = next ? "dark" : "light";
    updateTheme(value);
    setTheme(value);
  };

  return <main className="ui-theme min-h-screen bg-background font-ui text-sm text-foreground">
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-6">
        <div><Logo /><p className="mt-3 text-sm text-muted-foreground">Fundação visual · catálogo interno de componentes</p></div>
        <div className="flex items-center gap-3 rounded-full border border-border bg-card px-4 py-2.5">
          <span className="text-sm">Claro</span><Switch checked={theme === "dark"} onCheckedChange={toggleTheme} label="Alternar tema claro e escuro" /><span className="text-sm">Escuro</span>
          <Badge variant="outline">{theme === "dark" ? "Tema escuro" : "Tema claro"}</Badge>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Botões e etiquetas</CardTitle><CardDescription>Pílulas com foco visível e estados semânticos.</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap items-center gap-2"><Button><FilePlus2 />Novo desenho</Button><Button variant="secondary"><Sparkles />Ação secundária</Button><Button variant="outline">Contorno</Button><Button variant="ghost">Discreto</Button><Button variant="destructive">Excluir</Button></div>
            <div className="flex flex-wrap items-center gap-2" data-gallery="button-sizes"><Button size="lg">Grande</Button><Button>Padrão</Button><Button size="sm">Pequeno</Button><Button size="xs">Extra pequeno</Button><Button disabled>Desativado</Button><Button variant="link">Link</Button></div>
            <div className="flex flex-wrap items-center gap-2" data-gallery="button-icons"><Button size="icon-lg" variant="outline" aria-label="Ícone grande"><Bell /></Button><Button size="icon" variant="outline" aria-label="Ícone padrão"><Bell /></Button><Button size="icon-sm" variant="ghost" aria-label="Ícone pequeno"><Bell /></Button><Button size="icon-xs" variant="ghost" aria-label="Ícone extra pequeno"><Bell /></Button></div>
            <Separator />
            <div className="flex flex-wrap gap-2"><Badge>Ativo</Badge><Badge variant="secondary">Rascunho</Badge><Badge variant="outline">Compartilhado</Badge><Badge variant="destructive">Atenção</Badge><Badge variant="ghost">Discreto</Badge></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Campos e seletores</CardTitle><CardDescription>Controles arredondados, com rótulos e foco.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2"><Label htmlFor="gallery-name">Nome do desenho</Label><Input id="gallery-name" placeholder="Ex.: arquitetura da plataforma" /></div>
            <div className="space-y-2"><Label htmlFor="gallery-search">Busca com ícone</Label><div className="relative"><Icon icon={Search} className="absolute left-3 top-3 text-muted-foreground" /><Input id="gallery-search" className="pl-10" placeholder="Buscar desenhos" /></div></div>
            <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="gallery-kind">Tipo</Label><Select id="gallery-kind" defaultValue="flow"><option value="flow">Fluxograma</option><option value="system">Arquitetura</option></Select></div><div className="space-y-2"><Label htmlFor="gallery-notes">Descrição</Label><Textarea id="gallery-notes" placeholder="Uma breve descrição…" /></div></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Cartão e ações</CardTitle><CardDescription>Superfície plana com anel sutil e cantos de 14 px.</CardDescription></CardHeader>
          <CardContent><div className="rounded-xl bg-muted/60 p-4"><div className="mb-3 flex items-center justify-between"><Badge variant="secondary">Coleção</Badge><Tooltip content="Mais opções"><Button variant="ghost" size="xs" aria-label="Mais opções"><ChevronDown /></Button></Tooltip></div><p className="font-medium">Arquitetura do serviço</p><p className="mt-1 text-xs text-muted-foreground">Atualizado há pouco · 4 membros</p></div></CardContent>
          <CardFooter className="justify-between"><Button variant="outline" onClick={() => setDialogOpen(true)}>Abrir diálogo</Button><Button variant="ghost">Ver desenho <ArrowRight /></Button></CardFooter>
        </Card>

        <Card>
          <CardHeader><CardTitle>Estados e feedback</CardTitle><CardDescription>Separadores, carregamento e dica de contexto.</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center justify-between"><div><p className="font-medium">Notificações</p><p className="text-xs text-muted-foreground">Receba atualizações da coleção.</p></div><Switch checked={switchEnabled} onCheckedChange={setSwitchEnabled} label="Notificações" /></div>
            <Separator />
            <div className="flex items-center gap-3"><Skeleton className="size-10 !rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-2/5" /><Skeleton className="h-3 w-4/5" /></div><Tooltip content="Você está em dia"><span className="inline-flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon icon={Bell} /></span></Tooltip></div>
            <div className="flex items-center gap-2 rounded-xl bg-muted/50 p-3 text-sm"><Check className="size-4 text-muted-foreground" />Alterações salvas neste navegador.</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Ícones e marca</CardTitle><CardDescription>Lucide com traço 2 e a sakura do Kubo.</CardDescription></CardHeader>
          <CardContent className="flex items-center gap-7"><Logo /><div className="flex items-center gap-4 text-muted-foreground"><Icon icon={Search} /><Icon icon={Bell} /><Icon icon={FilePlus2} /><Sakura className="size-8" /></div></CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Papéis do conteúdo</CardTitle><CardDescription>Papéis semânticos do conteúdo (--role-*), separados dos tokens da interface.</CardDescription></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3">{semanticColors.map(([label, token]) => <div key={token} className="rounded-xl border border-border p-3"><p className="mb-2 text-xs font-medium">{label}</p><div className="flex gap-1.5"><span className="size-6 rounded-md" style={{ background: `var(--role-${token})` }} title="Traço" /><span className="size-6 rounded-md" style={{ background: `var(--role-${token}-soft)` }} title="Suave" /><span className="size-6 rounded-md border border-border" style={{ background: `var(--role-${token}-group)` }} title="Grupo" /></div></div>)}</CardContent>
        </Card>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title="Compartilhar desenho" description="Convide alguém para ver ou editar este desenho.">
        <div className="space-y-4"><Label htmlFor="share-link">Link de acesso</Label><div className="flex gap-2"><Input id="share-link" readOnly value="draw.oute.app/s/abc123" /><Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText("draw.oute.app/s/abc123"); setCopied(true); }}>Copiar</Button></div><p className="text-xs text-muted-foreground">{copied ? "Link copiado." : "Qualquer pessoa com o link pode ver."}</p><div className="flex justify-end"><Button variant="outline" onClick={() => setDialogOpen(false)}>Fechar</Button></div></div>
      </Dialog>
    </div>
  </main>;
}

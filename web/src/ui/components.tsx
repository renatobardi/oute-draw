import { forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type LabelHTMLAttributes, type MouseEvent, type ReactNode, type SelectHTMLAttributes, type SVGProps, type SyntheticEvent, type TextareaHTMLAttributes } from "react";
import { X, type LucideIcon, type LucideProps } from "lucide-react";

import { isOutside } from "./backdrop";
import { cn } from "./cn";
import { FOCUSABLE, guardOutside, wrapTab } from "./keys";

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "destructive" | "link";
type ButtonSize = "xs" | "sm" | "default" | "lg" | "icon-xs" | "icon-sm" | "icon" | "icon-lg";

// Receita do Kubo v3 (components/actions/Button): pílula, borda de 1 px transparente, afunda 1 px ao clicar.
const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: "h-6 gap-1 px-2.5 text-xs",
  sm: "h-8 gap-1 px-3 text-sm",
  default: "h-9 gap-1.5 px-3 text-sm",
  lg: "h-10 gap-1.5 px-4 text-sm",
  "icon-xs": "size-6 p-0 text-xs",
  "icon-sm": "size-8 p-0 text-sm",
  icon: "size-9 p-0 text-sm",
  "icon-lg": "size-10 p-0 text-sm",
};
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
  secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
  outline: "border-control-border bg-input/30 text-foreground hover:bg-input/50",
  ghost: "border-transparent text-foreground hover:bg-muted",
  destructive: "border-transparent bg-destructive/10 text-destructive-ink hover:bg-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30",
  link: "border-transparent text-primary underline underline-offset-4",
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }>(function Button({ className, variant = "primary", size = "default", ...props }, ref) {
  return <button ref={ref} className={cn("inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-control border bg-clip-padding font-medium [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 transition-colors outline-none focus-visible:border-focus-ring focus-visible:ring-3 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50", variant !== "link" && "active:translate-y-px", BUTTON_SIZES[size], BUTTON_VARIANTS[variant], className)} {...props} />;
});

// Seletor em pílula: duas ou mais opções lado a lado, uma marcada. Quem usa diz o papel (`aria-pressed`,
// ou `role="tab"` com `aria-selected`); aqui fica só a aparência, igual em todas as telas.
export function Segmented({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div role="group" className={cn("flex shrink-0 gap-0.5 rounded-control bg-muted p-0.5", className)} {...props} />;
}
export function SegmentedItem({ selected, icon = false, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { selected: boolean; icon?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex min-h-7 items-center justify-center rounded-control py-0.5 text-center text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50",
        icon ? "w-7" : "px-3",
        selected ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

// Opção de um grupo que quebra em várias linhas (estilo, espessura, papel): só a marcada tem fundo e borda.
// Quem usa diz o papel (`role="radio"` com `aria-checked`, ou `aria-pressed`).
export function OptionChip({ selected, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { selected: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-8 items-center gap-2 rounded-control border px-2.5 text-left text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-40",
        selected ? "border-foreground/20 bg-background font-medium shadow-sm" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

// Menu: a superfície e o item, iguais no workspace e no editor (decisão de 22/12/2026, #236). Abrir, fechar,
// posicionar e andar com as setas é de quem usa.
export const MENU_SURFACE = "rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg";
export const MenuItem = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { destructive?: boolean; indent?: boolean; hint?: string }>(function MenuItem(
  { className, destructive, indent, hint, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      role="menuitem"
      className={cn(
        "flex min-h-9 w-full shrink-0 items-center gap-2 rounded-xl py-2 pr-3 text-left text-sm outline-none disabled:pointer-events-none disabled:opacity-40",
        indent ? "pl-9" : "pl-3",
        destructive ? "text-destructive-ink hover:bg-destructive/10 focus-visible:bg-destructive/10" : "hover:bg-accent focus-visible:bg-accent",
        className,
      )}
      {...props}
    >
      {children}
      {hint && <kbd className="ml-auto pl-4 font-sans text-xs text-muted-foreground">{hint}</kbd>}
    </button>
  );
});

type BadgeVariant = "default" | "secondary" | "outline" | "destructive" | "ghost";
const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  default: "border-transparent bg-primary text-primary-foreground",
  secondary: "border-transparent bg-secondary text-secondary-foreground",
  outline: "border-border bg-input/30 text-foreground",
  destructive: "border-transparent bg-destructive/10 text-destructive-ink dark:bg-destructive/20",
  ghost: "border-transparent text-muted-foreground",
};
// Receita do Kubo v3 (components/actions/Badge): 20 px de altura, mesma linguagem de cor do botão.
export function Badge({ className, variant = "default", ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return <span className={cn("inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-full border px-2 text-xs font-medium [&_svg]:size-3", BADGE_VARIANTS[variant], className)} {...props} />;
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <section className={cn("rounded-card bg-card text-card-foreground ring-1 ring-foreground/10", className)} {...props} />;
}
export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("grid auto-rows-min grid-cols-[1fr_auto] gap-1.5 px-6 pt-6 pb-4", className)} {...props} />;
}
export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("col-start-1 text-base font-medium leading-tight tracking-tight", className)} {...props} />;
}
export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("col-start-1 text-xs text-muted-foreground", className)} {...props} />;
}
/** Ação do cabeçalho do card: fica à direita do título e da descrição. */
export function CardAction({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("col-start-2 row-span-2 row-start-1 self-start justify-self-end", className)} {...props} />;
}
export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-6 pb-6", className)} {...props} />;
}
export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-2 px-6 pb-6", className)} {...props} />;
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-sm font-medium leading-none", className)} {...props} />;
}
export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn("h-9 w-full rounded-control px-3 placeholder:text-muted-foreground border border-control-border bg-input/30 text-sm outline-none transition-colors focus-visible:border-focus-ring focus-visible:ring-3 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
}
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn("min-h-16 w-full resize-y rounded-xl p-3 placeholder:text-muted-foreground border border-control-border bg-input/30 text-sm outline-none transition-colors focus-visible:border-focus-ring focus-visible:ring-3 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
});
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn("h-9 w-full rounded-control px-3 border border-control-border bg-input/30 text-sm outline-none transition-colors focus-visible:border-focus-ring focus-visible:ring-3 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50", className)} {...props}>{children}</select>;
}

// Receita do Kubo v3 (components/forms/Switch): 32 x 18,4 px, desligado na cor de `--input`.
// O desenho é o do modelo (32 × 18,4 px); o `after` estende a área de toque para 36 × 26 px (#240).
export function Switch({ checked, onCheckedChange, label, className, disabled }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: string; className?: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onCheckedChange(!checked)} className={cn("relative inline-flex h-[18.4px] w-8 shrink-0 items-center rounded-full border border-transparent transition-colors outline-none after:absolute after:-inset-x-0.5 after:-inset-y-1 after:content-[''] focus-visible:border-focus-ring focus-visible:ring-3 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50", checked ? "bg-primary" : "bg-input", className)}><span className={cn("pointer-events-none block size-4 rounded-full bg-background shadow-[0_1px_2px_rgb(0_0_0/0.15)] transition-transform", checked ? "translate-x-[14px]" : "translate-x-px")} /></button>;
}

export function Separator({ className, orientation = "horizontal" }: { className?: string; orientation?: "horizontal" | "vertical" }) {
  return <div role="separator" aria-orientation={orientation} className={cn("shrink-0 bg-border", orientation === "horizontal" ? "h-px w-full" : "h-full w-px", className)} />;
}
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("animate-pulse rounded-xl bg-muted", className)} {...props} />;
}

type TooltipSide = "top" | "right" | "bottom" | "left";
const TOOLTIP_SIDES: Record<TooltipSide, string> = {
  top: "bottom-full left-1/2 mb-1.5 -translate-x-1/2",
  right: "left-full top-1/2 ml-1.5 -translate-y-1/2",
  bottom: "left-1/2 top-full mt-1.5 -translate-x-1/2",
  left: "right-full top-1/2 mr-1.5 -translate-y-1/2",
};
// Receita do Kubo v3 (components/surfaces/Skeleton, que traz o Tooltip): balão invertido, 12 px, `--radius-2xl`.
export function Tooltip({ content, children, side = "top" }: { content: string; children: ReactNode; side?: TooltipSide }) {
  return <span className="group/tooltip relative inline-flex"><span tabIndex={0} className="inline-flex">{children}</span><span role="tooltip" className={cn("invisible pointer-events-none absolute z-20 whitespace-nowrap rounded-2xl bg-foreground px-3 py-1.5 text-xs text-background opacity-0 transition group-hover/tooltip:visible group-hover/tooltip:opacity-100 group-focus-within/tooltip:visible group-focus-within/tooltip:opacity-100", TOOLTIP_SIDES[side])}>{content}</span></span>;
}

/** O canvas escuta o teclado e a área de transferência no documento: o que é da janela não chega lá. */
const keepInside = (e: SyntheticEvent) => e.stopPropagation();

/** Tab e Shift+Tab giram dentro da janela: o `<dialog>` modal, sozinho, deixa o foco sair para a barra do navegador (#476). */
const keepFocusInside = (e: KeyboardEvent<HTMLDialogElement>) => {
  keepInside(e);
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
  const dialog = e.currentTarget;
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
  const active = document.activeElement as HTMLElement | null;
  const wrap = wrapTab(items, active, e.shiftKey);
  if (!wrap) return;
  e.preventDefault();
  (wrap.to === "dialog" ? dialog : wrap.to).focus();
};

/**
 * Janela modal. Fecha pelo X, por Esc e, com `closeOnBackdrop`, por clique fora. `footer` leva as ações, à direita.
 * O X vem depois do conteúdo no DOM: ao abrir, o foco cai no primeiro controle do conteúdo, não nele.
 * `required`: sem X e sem fechar pelo navegador; quem usa também segura o Esc (`useEscape`).
 */
export function Dialog({ open, onOpenChange, title, description, children, footer, className, closeOnBackdrop, required }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children?: ReactNode; footer?: ReactNode; className?: string; closeOnBackdrop?: boolean; required?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // Só fecha quando o clique começa e termina no fundo: arrastar uma seleção para fora não conta.
  const pressedOutside = useRef(false);
  const onBackdrop = (e: MouseEvent<HTMLDialogElement>) => e.target === e.currentTarget && isOutside(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog) return guardOutside(window, dialog);
  }, [open]);
  return <dialog ref={dialogRef} tabIndex={-1} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} onCancel={(e) => required && e.target === e.currentTarget && e.preventDefault()} onClose={() => onOpenChange(false)} onKeyDown={keepFocusInside} onCut={keepInside} onPaste={keepInside} onPointerDown={(e) => (pressedOutside.current = onBackdrop(e))} onClick={(e) => closeOnBackdrop && pressedOutside.current && onBackdrop(e) && onOpenChange(false)} className={cn("m-auto w-[min(32rem,calc(100%-2rem))] rounded-4xl border-0 bg-popover p-0 text-popover-foreground ring-1 ring-foreground/10 backdrop:bg-black/35", className)}>
    <div className="relative">
      <div className="space-y-1 p-6 pr-14"><h2 id={titleId} className="text-base font-medium [overflow-wrap:anywhere]">{title}</h2>{description && <p id={descriptionId} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}</div>
      {children != null && children !== false && <div className="px-6 pb-6">{children}</div>}
      {footer && <div className="flex justify-end gap-2 px-6 pb-6">{footer}</div>}
      {!required && <Button type="button" variant="ghost" size="icon-sm" aria-label="Fechar" title="Fechar" className="absolute right-4 top-4" onClick={() => onOpenChange(false)}><X /></Button>}
    </div>
  </dialog>;
}

export function Icon({ icon: Lucide, className, ...props }: { icon: LucideIcon } & LucideProps) {
  return <Lucide size={16} strokeWidth={2} className={className} {...props} />;
}

// Sakura do Kubo: 5 pétalas com entalhe giradas de 72°, estames e ponto central.
// Segue --sakura-petal e --sakura-ink (claro: pétala rosa e tinta escura; escuro: sem preenchimento e tinta rosa).
const sakuraPetal = "M50,50 C38,43 33,27 39,15 C42,8 47,10 50,17 C53,10 58,8 61,15 C67,27 62,43 50,50 Z";
const sakuraArms = [0, 1, 2, 3, 4];
export function Sakura({ className, strokeWidth = 6, ...props }: SVGProps<SVGSVGElement> & { strokeWidth?: number }) {
  const ink = "var(--sakura-ink)";
  return <svg viewBox="0 0 100 100" fill="none" aria-hidden="true" className={className} {...props}>
    {sakuraArms.map((i) => <path key={`p${i}`} d={sakuraPetal} transform={`rotate(${i * 72} 50 50)`} fill="var(--sakura-petal)" stroke={ink} strokeWidth={strokeWidth} strokeLinejoin="round" />)}
    {sakuraArms.map((i) => <line key={`l${i}`} x1="50" y1="50" x2="50" y2="34" transform={`rotate(${i * 72 + 36} 50 50)`} stroke={ink} strokeWidth={strokeWidth * 0.55} strokeLinecap="round" />)}
    {sakuraArms.map((i) => <circle key={`c${i}`} cx="50" cy="33" r={strokeWidth * 0.5} transform={`rotate(${i * 72 + 36} 50 50)`} fill={ink} />)}
    <circle cx="50" cy="50" r={strokeWidth * 0.9} fill={ink} />
  </svg>;
}
export function Logo({ className }: { className?: string }) {
  return <span className={cn("inline-flex items-center gap-2.5", className)}><Sakura className="size-7" /><span className="text-lg font-semibold tracking-tight">Draw</span></span>;
}

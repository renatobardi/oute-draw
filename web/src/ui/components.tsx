import { forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type LabelHTMLAttributes, type MouseEvent, type ReactNode, type SelectHTMLAttributes, type SVGProps, type SyntheticEvent, type TextareaHTMLAttributes } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";

import { isOutside } from "./backdrop";
import { cn } from "./cn";
import { guardOutside } from "./keys";

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "destructive";
type ButtonSize = "xs" | "sm" | "default";

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }>(function Button({ className, variant = "primary", size = "default", ...props }, ref) {
  return <button ref={ref} className={cn("inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control font-medium [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 transition-colors outline-none active:translate-y-px focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50", size === "xs" ? "h-6 px-2.5 text-xs" : size === "sm" ? "h-8 px-3 text-sm" : "h-9 px-3 text-sm", variant === "primary" && "bg-primary text-primary-foreground hover:bg-primary/80", variant === "secondary" && "bg-secondary text-secondary-foreground hover:bg-secondary/80", variant === "outline" && "border border-input bg-input/30 text-foreground hover:bg-input/50", variant === "ghost" && "text-foreground hover:bg-muted", variant === "destructive" && "bg-destructive/10 text-destructive hover:bg-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30", className)} {...props} />;
});

type BadgeVariant = "default" | "secondary" | "outline" | "destructive";
export function Badge({ className, variant = "default", ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium [&_svg]:size-3", variant === "default" && "bg-primary text-primary-foreground", variant === "secondary" && "bg-secondary text-secondary-foreground", variant === "outline" && "border border-border text-foreground", variant === "destructive" && "bg-destructive/10 text-destructive dark:bg-destructive/20", className)} {...props} />;
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <section className={cn("rounded-card bg-card text-card-foreground ring-1 ring-foreground/10", className)} {...props} />;
}
export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5 px-6 pt-6 pb-4", className)} {...props} />;
}
export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-base font-medium tracking-tight", className)} {...props} />;
}
export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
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
  return <input className={cn("h-9 w-full rounded-control px-3 placeholder:text-muted-foreground border border-input bg-input/30 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
}
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn("min-h-24 w-full resize-y rounded-xl px-3 py-2.5 placeholder:text-muted-foreground border border-input bg-input/30 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
});
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn("h-9 w-full rounded-control px-3 border border-input bg-input/30 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50", className)} {...props}>{children}</select>;
}

export function Switch({ checked, onCheckedChange, label, className }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: string; className?: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onCheckedChange(!checked)} className={cn("relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50", checked ? "bg-primary" : "bg-muted", className)}><span className={cn("pointer-events-none absolute top-0.5 size-5 rounded-full bg-background shadow-sm transition-transform", checked ? "translate-x-[22px]" : "translate-x-0.5")} /></button>;
}

export function Separator({ className, orientation = "horizontal" }: { className?: string; orientation?: "horizontal" | "vertical" }) {
  return <div role="separator" aria-orientation={orientation} className={cn("shrink-0 bg-border", orientation === "horizontal" ? "h-px w-full" : "h-full w-px", className)} />;
}
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("animate-pulse rounded-lg bg-muted", className)} {...props} />;
}

export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return <span className="group/tooltip relative inline-flex"><span tabIndex={0} className="inline-flex">{children}</span><span role="tooltip" className="invisible pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1.5 text-xs text-background opacity-0 shadow-sm transition group-hover/tooltip:visible group-hover/tooltip:opacity-100 group-focus-within/tooltip:visible group-focus-within/tooltip:opacity-100">{content}</span></span>;
}

/** O canvas escuta o teclado e a área de transferência no documento: o que é da janela não chega lá. */
const keepInside = (e: SyntheticEvent) => e.stopPropagation();

export function Dialog({ open, onOpenChange, title, description, children, className, closeOnBackdrop }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode; className?: string; closeOnBackdrop?: boolean }) {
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
  return <dialog ref={dialogRef} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} onClose={() => onOpenChange(false)} onKeyDown={keepInside} onCut={keepInside} onPaste={keepInside} onPointerDown={(e) => (pressedOutside.current = onBackdrop(e))} onClick={(e) => closeOnBackdrop && pressedOutside.current && onBackdrop(e) && onOpenChange(false)} className={cn("m-auto w-[min(32rem,calc(100%-2rem))] rounded-4xl border-0 bg-popover p-0 text-popover-foreground ring-1 ring-foreground/10 backdrop:bg-black/35", className)}>
    <div className="space-y-1 p-6"><h2 id={titleId} className="text-base font-medium">{title}</h2>{description && <p id={descriptionId} className="text-sm text-muted-foreground">{description}</p>}</div>
    <div className="px-6 pb-6">{children}</div>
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

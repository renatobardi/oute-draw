import { useEffect, useId, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type LabelHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type SVGProps, type TextareaHTMLAttributes } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";

import { cn } from "./cn";

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "destructive";
type ButtonSize = "xs" | "sm" | "default";

export function Button({ className, variant = "primary", size = "default", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button className={cn("inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-medium transition active:translate-y-px focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50", size === "xs" ? "h-6 px-3 text-xs" : size === "sm" ? "h-8 px-3.5 text-sm" : "h-9 px-4 text-sm", variant === "primary" && "bg-primary text-primary-foreground hover:opacity-80", variant === "secondary" && "bg-secondary text-secondary-foreground hover:opacity-80", variant === "outline" && "border border-border bg-background text-foreground hover:bg-accent", variant === "ghost" && "text-foreground hover:bg-accent", variant === "destructive" && "bg-destructive/10 text-destructive hover:bg-destructive/15", className)} {...props} />;
}

type BadgeVariant = "default" | "secondary" | "outline" | "destructive";
export function Badge({ className, variant = "default", ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return <span className={cn("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium", variant === "default" && "bg-primary text-primary-foreground", variant === "secondary" && "bg-secondary text-secondary-foreground", variant === "outline" && "border border-border text-foreground", variant === "destructive" && "bg-destructive/10 text-destructive", className)} {...props} />;
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <section className={cn("rounded-card border border-foreground/10 bg-card text-card-foreground", className)} {...props} />;
}
export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5 p-5", className)} {...props} />;
}
export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-base font-medium tracking-tight", className)} {...props} />;
}
export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pb-5", className)} {...props} />;
}
export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-2 px-5 pb-5", className)} {...props} />;
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-sm font-medium leading-none", className)} {...props} />;
}
export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn("h-10 w-full rounded-control border border-input bg-background px-4 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
}
export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("min-h-24 w-full resize-y rounded-2xl border border-input bg-background px-4 py-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
}
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn("h-10 w-full rounded-control border border-input bg-background px-4 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40", className)} {...props}>{children}</select>;
}

export function Switch({ checked, onCheckedChange, label, className }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: string; className?: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onCheckedChange(!checked)} className={cn("relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring", checked ? "bg-primary" : "bg-muted", className)}><span className={cn("pointer-events-none absolute top-0.5 size-5 rounded-full bg-background shadow-sm transition-transform", checked ? "translate-x-[22px]" : "translate-x-0.5")} /></button>;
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

export function Dialog({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={dialogRef} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} onClose={() => onOpenChange(false)} className="w-[min(32rem,calc(100%-2rem))] rounded-4xl border border-border bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-black/35">
    <div className="space-y-1 p-6"><h2 id={titleId} className="text-base font-medium">{title}</h2>{description && <p id={descriptionId} className="text-sm text-muted-foreground">{description}</p>}</div>
    <div className="px-6 pb-6">{children}</div>
  </dialog>;
}

export function Icon({ icon: Lucide, className, ...props }: { icon: LucideIcon } & LucideProps) {
  return <Lucide size={16} strokeWidth={2} className={className} {...props} />;
}

export function Sakura({ className, ...props }: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className} {...props}>
    <path d="M24 22C18 8 23 3 25 3c3 0 8 6 2 19M26 22C39 15 45 18 45 21c0 3-6 8-19 4M26 25c13 7 13 14 10 16-3 2-10-1-12-14M23 26C13 38 7 37 5 34c-2-3 1-10 15-11M22 23C9 20 6 14 8 11c2-3 10-3 16 9" fill="var(--sakura-petal)" stroke="var(--sakura-ink)" strokeWidth="1.7" />
    <circle cx="24" cy="24" r="3" fill="var(--sakura-ink)" />
    <path d="m24 21-2-7m4 8 6-4m-5 8 7 3m-10 0-4 6m1-11-7-2" stroke="var(--sakura-ink)" strokeWidth="1.4" strokeLinecap="round" />
  </svg>;
}
export function Logo({ className }: { className?: string }) {
  return <span className={cn("inline-flex items-center gap-2.5", className)}><Sakura className="size-7" /><span className="text-2xl font-semibold tracking-tight">Draw</span></span>;
}

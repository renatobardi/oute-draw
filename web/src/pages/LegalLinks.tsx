import { publishedVersion } from "../legal";
import { cn } from "../ui/cn";

/** Os links dos documentos, só quando o servidor os publica. Abrem em outra aba: nada do que está na tela se perde. */
export const LegalLinks = ({ className }: { className?: string }) =>
  publishedVersion() ? (
    <nav aria-label="Documentos" className={cn("flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground", className)}>
      {[
        ["/privacidade", "Privacidade"],
        ["/termos", "Termos de uso"],
      ].map(([href, label]) => (
        <a key={href} href={href} target="_blank" rel="noopener" className="rounded-md text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-focus-ring">
          {label}
        </a>
      ))}
    </nav>
  ) : null;

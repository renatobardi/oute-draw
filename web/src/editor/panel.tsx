// As três faixas de um painel lateral (prints 05-editor-comentarios, -historico e -slides):
// ações no alto, lista que rola e rodapé fixo. O cabeçalho com o título é do Editor.
import type { ReactNode } from "react";

import { cn } from "../ui/cn";

export const PanelToolbar = ({ children }: { children: ReactNode }) => <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3">{children}</div>;

export const PanelBody = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3", className)}>{children}</div>;

export const PanelFooter = ({ children }: { children: ReactNode }) => <div className="flex shrink-0 flex-col gap-2 border-t border-border px-4 py-3">{children}</div>;

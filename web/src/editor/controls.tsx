// Peças do editor montadas sobre o DS: botão de texto e tela de aviso.
import type { ComponentProps, ReactNode } from "react";

import { Button } from "../ui/components";
import { cn } from "../ui/cn";

/** Botão do DS com tamanho e tipo padrão para o editor. */
export const Action = ({ variant = "outline", size = "sm", type = "button", children, ...props }: ComponentProps<typeof Button>) => (
  <Button variant={variant} size={size} type={type} {...props}>
    {children}
  </Button>
);

/** Classes de uma tela inteira de aviso (carregando, erro). */
const screenClass = "ui-theme flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center font-ui text-sm text-foreground";

export const Screen = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <div className={cn(screenClass, muted && "text-muted-foreground")}>{children}</div>
);

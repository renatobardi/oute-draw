// Peças do editor montadas sobre o DS: botão de texto e tela de aviso.
import type { ComponentProps, ReactNode } from "react";

import { Button } from "../ui/components";
import { cn } from "../ui/cn";

const TONE = {
  primary: "text-primary-foreground",
  secondary: "text-secondary-foreground",
  outline: "text-foreground",
  ghost: "text-foreground",
  destructive: "text-destructive",
};

/**
 * Botão do DS com a cor do texto no próprio rótulo: quem chega pelo workspace ainda tem o
 * styles.css na página (issue #11), que pinta `button { color: inherit }` fora das camadas.
 */
export const Action = ({ variant = "outline", size = "sm", type = "button", children, ...props }: ComponentProps<typeof Button>) => (
  <Button variant={variant} size={size} type={type} {...props}>
    <span className={TONE[variant]}>{children}</span>
  </Button>
);

/** Classes de uma tela inteira de aviso ou de entrada (carregando, erro, senha do link). */
export const screenClass = "ui-theme flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center font-ui text-sm text-foreground";

export const Screen = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <div className={cn(screenClass, muted && "text-muted-foreground")}>{children}</div>
);

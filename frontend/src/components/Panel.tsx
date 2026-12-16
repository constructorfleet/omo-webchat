import type { HTMLAttributes, ReactNode } from "react";

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, "children" | "className"> {
  readonly as?: "div" | "section";
  readonly children: ReactNode;
  readonly className?: string;
  readonly variant?: "surface" | "raised";
}

export function Panel({ as: Element = "div", children, className = "", variant = "surface", ...props }: PanelProps) {
  return (
    <Element
      {...props}
      className={`th-panel th-panel--${variant}${className ? ` ${className}` : ""}`}
    >
      {children}
    </Element>
  );
}

import type { ReactNode } from "react";

export interface LoadingStatusProps {
  readonly children: ReactNode;
  readonly className?: string;
}

export function LoadingStatus({ children, className = "" }: LoadingStatusProps) {
  return (
    <p className={`th-loading-status${className ? ` ${className}` : ""}`} role="status" aria-busy="true">
      <span className="th-loading-spinner" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

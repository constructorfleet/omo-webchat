import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import type { ToastKind } from "../../components/SessionTree";

interface Notice {
  readonly message: string;
  readonly kind: ToastKind | undefined;
}

/**
 * Inline feedback for file surfaces opened from Settings and the admin
 * console, which sit outside the chat view's toast host.
 */
export function useFileNotice(): { readonly notify: (message: string, kind?: ToastKind) => void; readonly notice: ReactNode } {
  const [current, setCurrent] = useState<Notice | null>(null);
  const notify = useCallback((message: string, kind?: ToastKind): void => setCurrent({ message, kind }), []);
  const notice = current === null ? null : (
    <p
      className={`th-pfiles-feedback${current.kind === "error" ? " th-pfiles-feedback--error" : ""}`}
      role={current.kind === "error" ? "alert" : "status"}
    >
      {current.message}
    </p>
  );
  return { notify, notice };
}

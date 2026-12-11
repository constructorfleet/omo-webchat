import { useState } from "react";
import type { TurnDisplayMode } from "../../lib/turnDisplaySettings";

interface HookCardProps {
  readonly hookType: string;
  readonly text: string;
  readonly displayMode?: TurnDisplayMode | undefined;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: (open: boolean) => void;
}

export function HookCard({ hookType, text, displayMode, open: controlledOpen, onOpenChange }: HookCardProps) {
  const [userChoice, setUserChoice] = useState<boolean | null>(null);
  const open = controlledOpen ?? userChoice ?? displayMode === "expanded";
  const preview = text.length > 80 ? `${text.slice(0, 80)}…` : text;

  if (displayMode === "hide") return null;
  if (displayMode === "minimal") {
    return (
      <div className="th-tool th-hook th-hook--minimal">
        <span className="th-tool-name">{hookType}</span>
        {preview.length > 0 && <span className="th-tool-preview">{preview}</span>}
      </div>
    );
  }
  return (
    <div className="th-tool th-hook" data-hook-type={hookType}>
      <button
        type="button"
        className="th-tool-head"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          onOpenChange?.(next);
          if (!onOpenChange) setUserChoice(next);
        }}
      >
        <span className="th-tool-name">{hookType}</span>
        {!open && preview.length > 0 && <span className="th-tool-preview">{preview}</span>}
      </button>
      {open && text.length > 0 && <pre className="th-tool-body">{text}</pre>}
    </div>
  );
}

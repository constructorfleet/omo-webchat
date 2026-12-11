import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { CopyControl } from "./CopyControl";

interface ToolCardBodyProps {
  readonly command?: string | undefined;
  readonly code?: string | undefined;
  readonly codeLanguage?: string | undefined;
  readonly inputJson?: string | undefined;
  readonly text: string;
}

export function ToolCardBody({ command, code, codeLanguage, inputJson, text }: ToolCardBodyProps) {
  const { t } = useT();
  const outputRef = useRef<HTMLPreElement | null>(null);
  const [outputClipped, setOutputClipped] = useState(false);

  useLayoutEffect(() => {
    const element = outputRef.current;
    if (element === null) {
      setOutputClipped(false);
      return;
    }
    const measure = (): void => {
      const clipped = element.scrollHeight > element.clientHeight + 1;
      const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 2;
      setOutputClipped(clipped && !atBottom);
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(measure);
      observer.observe(element);
    }
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [text]);

  return (
    <div className="th-tool-body">
      {command !== undefined && (
        <section className="th-tool-section">
          <div className="th-tool-caption-row"><span className="th-tool-caption">{t("tool.command")}</span>
          <CopyControl label={t("tool.copyCommand")} text={command} iconOnly /></div>
          <pre className="th-tool-io">{command}</pre>
        </section>
      )}
      {code !== undefined && (
        <section className="th-tool-section">
          <div className="th-tool-caption-row"><span className="th-tool-caption">{t("tool.code")}</span></div>
          <pre className="th-tool-io"><code className={codeLanguage}>{code}</code></pre>
        </section>
      )}
      {inputJson !== undefined && (
        <section className="th-tool-section">
          <div className="th-tool-caption-row"><span className="th-tool-caption">{t("tool.input")}</span>
          <CopyControl label={t("tool.copyInput")} text={inputJson} iconOnly /></div>
          <pre className="th-tool-io">{inputJson}</pre>
        </section>
      )}
      {text.length > 0 && (
        <section className="th-tool-section">
          <div className="th-tool-caption-row"><span className="th-tool-caption">{t("tool.output")}</span>
          <CopyControl label={t("tool.copyOutput")} text={text} iconOnly /></div>
          <pre
            ref={outputRef}
            className="th-tool-io th-tool-output"
            data-clipped={outputClipped ? "true" : undefined}
          >{text}</pre>
        </section>
      )}
    </div>
  );
}

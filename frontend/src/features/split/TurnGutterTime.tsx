import { useMemo } from "react";
import { useT } from "../../i18n";

export interface TurnGutterTimeProps {
  /** Turn time (epoch ms). */
  readonly at: number;
}

/**
 * Hover/focus-revealed turn time for the transcript's left gutter. The short
 * locale time is the visible text; the full date and time ride in the title.
 * Visibility and the narrow-pane opt-out live in chat-transcript.css.
 */
export function TurnGutterTime({ at }: TurnGutterTimeProps) {
  const { lang } = useT();
  const formats = useMemo(
    () => ({
      short: new Intl.DateTimeFormat(lang, { timeStyle: "short" }),
      full: new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "medium" }),
    }),
    [lang],
  );
  const date = new Date(at);
  return (
    <time className="th-chat-turn-time" dateTime={date.toISOString()} title={formats.full.format(date)}>
      {formats.short.format(date)}
    </time>
  );
}

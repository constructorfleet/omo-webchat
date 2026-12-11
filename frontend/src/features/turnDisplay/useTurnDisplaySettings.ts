import { useCallback, useEffect, useState } from "react";
import {
  getTurnDisplaySettings,
  setTurnDisplayMode,
  type TurnBlockType,
  type TurnDisplayData,
  type TurnDisplayMode,
  type TurnDisplayScope,
} from "../../lib/turnDisplaySettings";

const DISPLAY_SETTINGS_EVENT = "th-turn-display-settings-changed";

export interface TurnDisplaySettingsState {
  readonly data: TurnDisplayData | null;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly failed: boolean;
  readonly reload: () => void;
  readonly setMode: (block: TurnBlockType, mode: TurnDisplayMode | undefined) => Promise<void>;
}

function scopeKey(scope: TurnDisplayScope): string {
  switch (scope.kind) {
    case "user":
      return "user";
    case "project":
      return `project:${scope.wsId}`;
    case "conversation":
      return `conversation:${scope.wsId}:${scope.chatId}`;
  }
}

export function useTurnDisplaySettings(scope: TurnDisplayScope): TurnDisplaySettingsState {
  const key = scopeKey(scope);
  const [data, setData] = useState<TurnDisplayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    void getTurnDisplaySettings(scope, controller.signal)
      .then((next) => setData(next))
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [key, revision]);

  useEffect(() => {
    const changed = (): void => {
      setRevision((value) => value + 1);
    };
    window.addEventListener(DISPLAY_SETTINGS_EVENT, changed);
    return () => window.removeEventListener(DISPLAY_SETTINGS_EVENT, changed);
  }, [key]);

  const reload = useCallback((): void => {
    setRevision((value) => value + 1);
  }, []);

  const setMode = useCallback(async (
    block: TurnBlockType,
    mode: TurnDisplayMode | undefined,
  ): Promise<void> => {
    setSaving(true);
    setFailed(false);
    try {
      const next = await setTurnDisplayMode(scope, block, mode);
      setData(next);
      window.dispatchEvent(new Event(DISPLAY_SETTINGS_EVENT));
    } catch (error: unknown) {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }, [key]);

  return { data, loading, saving, failed, reload, setMode };
}

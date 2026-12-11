import { useCallback, useRef, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { useT } from "../../i18n";
import {
  NATIVE_CONFIG_TEMPLATE,
  nativeConfigErrorKey,
  readNativeConfig,
  writeNativeConfig,
} from "./nativeConfig";
import type { NativeConfig, NativeConfigKind, NativeConfigScope } from "./nativeConfig";

/** One scope+kind document: loaded state, the saved baseline, and the draft. */
export type NativeDocEntry =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | {
    readonly status: "ready";
    readonly doc: NativeConfig;
    readonly baseline: string;
    readonly draft: string;
    readonly saving: boolean;
    readonly saveError: string | null;
    readonly saved: boolean;
  };

export type NativeDocMap = Readonly<Record<string, NativeDocEntry>>;

function isDirtyEntry(entry: NativeDocEntry | undefined): boolean {
  return entry !== undefined && entry.status === "ready" && entry.draft !== entry.baseline;
}

export interface NativeConfigDocs {
  readonly docs: NativeDocMap;
  readonly dirty: boolean;
  readonly load: (key: string, target: NativeConfigScope, kind: NativeConfigKind, signal?: AbortSignal) => Promise<void>;
  readonly changeDraft: (key: string, value: string) => void;
  readonly save: (key: string, target: NativeConfigScope, kind: NativeConfigKind) => Promise<void>;
  readonly reload: (key: string, target: NativeConfigScope, kind: NativeConfigKind) => Promise<void>;
  readonly confirmDialog: ReturnType<typeof useConfirm>["dialog"];
}

/** Draft key for one scope tab and kind. */
export function docKey(scopeKey: string, kind: NativeConfigKind): string {
  return `${scopeKey}/${kind}`;
}

/** Draft state for every visited scope+kind document, one entry per key. */
export function useNativeConfigDocs(): NativeConfigDocs {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [docs, setDocs] = useState<NativeDocMap>({});
  const docsRef = useRef(docs);
  docsRef.current = docs;

  const load = useCallback(async (
    key: string,
    target: NativeConfigScope,
    kind: NativeConfigKind,
    signal?: AbortSignal,
  ): Promise<void> => {
    setDocs((current) => ({ ...current, [key]: { status: "loading" } }));
    try {
      const doc = await readNativeConfig(target, kind, signal);
      if (signal?.aborted) return;
      const baseline = doc.exists ? doc.content : NATIVE_CONFIG_TEMPLATE[kind];
      setDocs((current) => ({
        ...current,
        [key]: { status: "ready", doc, baseline, draft: baseline, saving: false, saveError: null, saved: false },
      }));
    } catch (failure) {
      if (signal?.aborted || !(failure instanceof Error)) return;
      setDocs((current) => ({ ...current, [key]: { status: "error", message: t(nativeConfigErrorKey(failure)) } }));
    }
  }, [t]);

  const changeDraft = useCallback((key: string, value: string): void => {
    setDocs((current) => {
      const entry = current[key];
      if (entry === undefined || entry.status !== "ready" || entry.draft === value) return current;
      return { ...current, [key]: { ...entry, draft: value, saved: false } };
    });
  }, []);

  const save = useCallback(async (key: string, target: NativeConfigScope, kind: NativeConfigKind): Promise<void> => {
    const entry = docsRef.current[key];
    if (entry === undefined || entry.status !== "ready" || entry.saving || entry.draft === entry.baseline) return;
    setDocs((current) => {
      const latest = current[key];
      if (latest === undefined || latest.status !== "ready") return current;
      return { ...current, [key]: { ...latest, saving: true, saveError: null, saved: false } };
    });
    try {
      const doc = await writeNativeConfig(target, kind, entry.draft);
      setDocs((current) => {
        const latest = current[key];
        if (latest === undefined || latest.status !== "ready") return current;
        return {
          ...current,
          [key]: { ...latest, doc, baseline: entry.draft, saving: false, saveError: null, saved: true },
        };
      });
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setDocs((current) => {
        const latest = current[key];
        if (latest === undefined || latest.status !== "ready") return current;
        return {
          ...current,
          [key]: { ...latest, saving: false, saveError: t(nativeConfigErrorKey(failure)), saved: false },
        };
      });
    }
  }, [t]);

  const reload = useCallback(async (
    key: string,
    target: NativeConfigScope,
    kind: NativeConfigKind,
  ): Promise<void> => {
    if (isDirtyEntry(docsRef.current[key])) {
      const accepted = await confirm({
        title: t("resources.discardTitle"),
        message: t("resources.discardMessage"),
        confirmLabel: t("resources.discardConfirm"),
        cancelLabel: t("common.cancel"),
        danger: true,
      });
      if (!accepted) return;
    }
    await load(key, target, kind);
  }, [confirm, load, t]);

  return { docs, dirty: Object.values(docs).some(isDirtyEntry), load, changeDraft, save, reload, confirmDialog };
}

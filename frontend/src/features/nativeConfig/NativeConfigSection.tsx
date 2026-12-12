import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { useT } from "../../i18n";
import type { NativeConfigKind, NativeConfigScope } from "./nativeConfig";
import { docKey, useNativeConfigDocs } from "./useNativeConfigDocs";
import { kindLabelKey, NativeDocPanel } from "./NativeDocPanel";
import type { ScopeOption } from "./NativeDocPanel";
import "../../styles/native-config.css";

const NATIVE_KINDS: readonly NativeConfigKind[] = ["mcp", "lsp"];

export type NativeConfigSectionScope = "personal" | "global" | { readonly kind: "project"; readonly wsId: string };

export interface NativeConfigSectionProps {
  readonly active: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly scope?: NativeConfigSectionScope;
}

function scopeKey(scope: NativeConfigSectionScope): string {
  return typeof scope === "string" ? scope : `project:${scope.wsId}`;
}

function scopeOption(scope: NativeConfigSectionScope, t: ReturnType<typeof useT>["t"]): ScopeOption {
  if (scope === "global") {
    return {
      key: "global",
      scope: { kind: "global" },
      tabId: "th-native-tab-global",
      panelId: "th-native-panel-global",
      label: t("nativeConfig.scope.global"),
      roleLabel: t("nativeConfig.role.admin"),
    };
  }
  if (scope !== "personal") {
    const target: NativeConfigScope = { kind: "project", wsId: scope.wsId };
    return {
      key: scopeKey(scope),
      scope: target,
      tabId: "th-native-tab-project",
      panelId: "th-native-panel-project",
      label: t("nativeConfig.scope.project"),
      roleLabel: t("nativeConfig.role.editor"),
    };
  }
  return {
    key: "personal",
    scope: { kind: "personal" },
    tabId: "th-native-tab-personal",
    panelId: "th-native-panel-personal",
    label: t("nativeConfig.scope.personal"),
    roleLabel: t("nativeConfig.role.personal"),
  };
}

export function NativeConfigSection({ active, onDirtyChange, scope = "personal" }: NativeConfigSectionProps): ReactElement {
  const { t } = useT();
  const { docs, dirty, load, changeDraft, save, reload, confirmDialog } = useNativeConfigDocs();
  const key = scopeKey(scope);
  const loadRef = useRef(load);
  loadRef.current = load;
  const loadedKeys = useRef<ReadonlySet<string>>(new Set());
  const option = scopeOption(scope, t);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!active) return;
    for (const kind of NATIVE_KINDS) {
      const docId = docKey(key, kind);
      if (loadedKeys.current.has(docId)) continue;
      loadedKeys.current = new Set([...loadedKeys.current, docId]);
      void loadRef.current(docId, option.scope, kind);
    }
  }, [active, option.scope, key]);

  return (
    <section className="th-admin-resource-group th-native-config" aria-labelledby="th-native-config-title">
      <h4 id="th-native-config-title">
        {t(scope === "global" ? "nativeConfig.globalTitle" : scope === "personal" ? "nativeConfig.title" : "nativeConfig.projectTitleShort")}
      </h4>
      <p className="th-admin-help">
        {t(scope === "global" ? "nativeConfig.globalHelp" : scope === "personal" ? "nativeConfig.help" : "nativeConfig.projectHelp")}
      </p>
      {NATIVE_KINDS.map((kind) => (
        <section
          key={kind}
          className="th-native-kind"
          aria-labelledby={`th-native-kind-${scope}-${kind}`}
          data-th-kind={kind}
        >
          <h5 id={`th-native-kind-${scope}-${kind}`} className="th-native-kind-title">
            {t(kindLabelKey(kind))}
          </h5>
          {active ? (
            <NativeDocPanel
              option={option}
              kind={kind}
              entry={docs[docKey(key, kind)]}
              t={t}
              load={load}
              changeDraft={changeDraft}
              save={save}
              reload={reload}
            />
          ) : null}
        </section>
      ))}
      {confirmDialog}
    </section>
  );
}

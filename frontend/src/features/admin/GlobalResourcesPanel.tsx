import { useT } from "../../i18n";
import { NativeConfigSection } from "../nativeConfig/NativeConfigSection";
import { ResourceScopePanel } from "../resources/ResourceScopePanel";

export interface GlobalResourcesPanelProps {
  readonly onDirtyChange: (dirty: boolean) => void;
}

export function GlobalResourcesPanel({ onDirtyChange }: GlobalResourcesPanelProps) {
  const { t } = useT();
  return (
    <>
      <ResourceScopePanel
        scope="global"
        scopeLabel={t("admin.resources.title")}
        canManage
        active
        onDirtyChange={onDirtyChange}
      />
      <NativeConfigSection active onDirtyChange={onDirtyChange} scope="global" />
    </>
  );
}

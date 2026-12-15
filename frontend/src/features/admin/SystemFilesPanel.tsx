import { IconAlert } from "../../components/icons";
import { useT } from "../../i18n";
import { FileExplorer } from "../projectFiles/FileExplorer";
import { useFileNotice } from "../projectFiles/useFileNotice";
import { systemFileSource } from "./systemFiles";

export interface SystemFilesPanelProps {
  readonly onDirtyChange: (dirty: boolean) => void;
}

export function SystemFilesPanel({ onDirtyChange }: SystemFilesPanelProps) {
  const { t } = useT();
  const { notify, notice } = useFileNotice();
  return (
    <div className="th-pfiles th-admin-files">
      <p className="th-admin-files-warning" role="note">
        <IconAlert size={15} />
        <span>{t("admin.files.warning")}</span>
      </p>
      {notice}
      <FileExplorer
        source={systemFileSource}
        rootPath=""
        treeLabel={t("admin.files.treeLabel")}
        notify={notify}
        onDirtyChange={onDirtyChange}
      />
    </div>
  );
}

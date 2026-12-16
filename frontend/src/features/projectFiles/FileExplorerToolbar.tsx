import { useState } from "react";
import type { FormEvent } from "react";
import { IconPlus, IconTrash } from "../../components/icons";
import { useT } from "../../i18n";

export interface FileExplorerToolbarProps {
  /** Absolute path of the folder the actions apply to. */
  readonly folder: string;
  readonly canCreate: boolean;
  readonly canDelete: boolean;
  readonly onCreate: (name: string) => Promise<boolean>;
  readonly onDelete: () => void;
}

export function FileExplorerToolbar({ folder, canCreate, canDelete, onCreate, onDelete }: FileExplorerToolbarProps) {
  const { t } = useT();
  const [draft, setDraft] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const name = draft?.trim() ?? "";
    if (name.length > 0 && (await onCreate(name))) setDraft(null);
  };

  return (
    <div className="th-pfiles-toolbar">
      <div className="th-pfiles-toolbar-head">
        <span className="th-pfiles-toolbar-path" title={folder}><bdi>{folder}</bdi></span>
        {canDelete ? (
          <button type="button" className="th-btn th-btn--ghost th-pfiles-trash" aria-label={t("files.deleteFolder")} title={t("files.deleteFolder")} onClick={onDelete}>
            <IconTrash size={20} />
          </button>
        ) : null}
      </div>
      {draft === null ? (
        <div className="th-pfiles-toolbar-actions">
          {canCreate ? (
            <button type="button" className="th-btn th-btn--ghost" onClick={() => setDraft("")}>
              <IconPlus size={13} />
              {t("files.newFolder")}
            </button>
          ) : null}
        </div>
      ) : (
        <form className="th-pfiles-toolbar-actions" onSubmit={(event) => void submit(event)}>
          <input
            className="th-input th-pfiles-folder-input"
            value={draft}
            aria-label={t("files.folderName")}
            placeholder={t("files.folderName")}
            autoFocus
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
          <button type="submit" className="th-btn th-btn--primary" disabled={draft.trim().length === 0}>
            {t("files.create")}
          </button>
          <button type="button" className="th-btn th-btn--ghost" onClick={() => setDraft(null)}>
            {t("common.cancel")}
          </button>
        </form>
      )}
    </div>
  );
}

import { useT } from "../../i18n";
import type { ExternalDirectoryPermissionDetails } from "./permissionPrompt";

export interface ExternalDirectoryPermissionPromptProps {
  readonly details: ExternalDirectoryPermissionDetails;
}

/** Structured external-directory permission details: the exact paths the
 *  engine is asking to reach, rendered outside the truncated modal title. */
export function ExternalDirectoryPermissionPrompt({ details }: ExternalDirectoryPermissionPromptProps) {
  const { t } = useT();
  const why = details.description ?? (
    details.access === "generic"
      ? t("approval.permission.why.generic")
      : t(`approval.permission.why.${details.access}`, { tool: details.toolName ?? t("approval.permission.tool.generic") })
  );
  return (
    <div className="th-permission-prompt" data-permission="external_directory">
      <div className="th-permission-access" data-access={details.access}>
        {t(`approval.permission.access.${details.access}`)}
      </div>
      <p className="th-permission-why">{why}</p>
      {details.command && (
        <div className="th-permission-section">
          <span className="th-permission-label">{t("approval.permission.command")}</span>
          <code className="th-permission-command">{details.command}</code>
        </div>
      )}
      <div className="th-permission-section">
        <span className="th-permission-label">{t("approval.permission.paths")}</span>
        <ul className="th-permission-paths">
          {details.paths.map((path) => (
            <li key={path} className="th-permission-path">
              <code>{path}</code>
            </li>
          ))}
        </ul>
      </div>
      {details.requestedPaths.length > 0 && (
        <div className="th-permission-section">
          <span className="th-permission-label">{t("approval.permission.requestedPaths")}</span>
          <ul className="th-permission-paths">
            {details.requestedPaths.map((path) => (
              <li key={path} className="th-permission-path">
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

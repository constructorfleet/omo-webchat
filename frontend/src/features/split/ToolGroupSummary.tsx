import { useT } from "../../i18n";

/** Summary only: invocation disclosures retain their own state and identity. */
export function ToolGroupSummary({ names }: { readonly names: readonly string[] }) {
  const { t } = useT();
  if (names.length < 2) return null;
  return <div className="th-tool-group-summary" data-tool-group-summary>
    <strong>{t("tool.groupCount", { count: names.length })}</strong>
    <span>{names.join(", ")}</span>
  </div>;
}

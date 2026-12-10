import type { ToolAuthField } from "./toolAuthCatalog";

export function toolAuthFieldsComplete(
  fields: readonly ToolAuthField[],
  values: Readonly<Record<string, string>>,
): boolean {
  return fields.every((field) => !field.required || (values[field.name] ?? "") !== "");
}

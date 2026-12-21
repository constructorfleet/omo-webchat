import { contextBootstrap, projectDocumentTerms } from "./omo-webchat-project-hooks-context.js";

export async function contextSlice(projectRoot, prompt, options) {
  const query = projectDocumentTerms(typeof prompt === "string" ? prompt : "");
  if (query.size === 0) {
    return { details: { hookId: "context-slice", status: "empty", files: [], issues: [] }, content: "" };
  }
  const hydrated = await contextBootstrap(projectRoot, options);
  const issues = [...hydrated.details.issues];
  const maxItems = Number.isInteger(options.maxItems)
    ? Math.max(1, Math.min(options.maxItems, 10))
    : 5;
  const minScore = typeof options.minScore === "number" && Number.isFinite(options.minScore)
    ? Math.max(0, Math.min(options.minScore, 1))
    : 0.1;
  const files = hydrated.documents
    .map((document) => {
      const terms = projectDocumentTerms(document.content);
      const matchedTerms = [...query].filter((term) => terms.has(term));
      return { ...document, matchedTerms, score: matchedTerms.length / query.size };
    })
    .filter((document) => document.score >= minScore && document.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, maxItems);
  const details = {
    hookId: "context-slice",
    status: files.length === 0 ? issues.length > 0 ? "partial" : "empty" : issues.length > 0 ? "partial" : "sliced",
    files: files.map(({ name, matchedTerms, score, truncated }) => ({
      path: name,
      matchedTerms,
      score,
      truncated,
    })),
    issues,
  };
  return {
    details,
    content: files.length === 0
      ? ""
      : `Project context relevant to this subagent assignment:\n${files.map((file) =>
        `--- ${file.name} ---\n${file.content}`,
      ).join("\n\n")}`,
  };
}

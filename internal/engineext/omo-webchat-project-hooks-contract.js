import { isRecord, stringValues } from "./omo-webchat-project-hooks-utils.js";

const MAX_CONTRACT_ITEMS = 8;
const MAX_CONTRACT_ITEM_LENGTH = 800;
const MAX_ASSIGNMENT_LENGTH = 8 * 1024;

const DEFAULT_ACCEPTANCE_CRITERIA = [
  "Satisfy every explicit requirement in the original assignment and listed objectives.",
  "Verify claims with direct evidence and report checks that could not run.",
];
const DEFAULT_CONSTRAINTS = [
  "Stay within the assignment scope and follow applicable project instructions.",
  "Preserve unrelated workspace changes and report conflicts.",
];
const DEFAULT_DELIVERABLES = [
  "Return the requested work or findings with validation evidence.",
  "List unresolved items, assumptions, and unverified results.",
];

function contractItems(configured, defaults) {
  const items = stringValues(configured)
    .map((item) => item.trim().slice(0, MAX_CONTRACT_ITEM_LENGTH))
    .filter((item) => item.length > 0)
    .slice(0, MAX_CONTRACT_ITEMS);
  return [...new Set([...defaults, ...items])];
}

export function taskContract(prompt, options) {
  const assignment = typeof prompt === "string" && prompt.trim().length > 0
    ? prompt.trim().slice(0, MAX_ASSIGNMENT_LENGTH)
    : "No assignment prompt was provided.";
  const objectives = contractItems(options.objectives, ["Complete the assignment stated below."]);
  const acceptanceCriteria = contractItems(options.acceptanceCriteria, DEFAULT_ACCEPTANCE_CRITERIA);
  const constraints = contractItems(options.constraints, DEFAULT_CONSTRAINTS);
  const deliverables = contractItems(options.deliverables, DEFAULT_DELIVERABLES);
  const section = (title, items, prefix) => `${title}:\n${items.map((item, index) =>
    `- ${prefix === undefined ? "" : `${prefix}-${index + 1}: `}${item}`,
  ).join("\n")}`;
  return {
    details: {
      hookId: "task-contract",
      status: "contracted",
      objectives,
      acceptanceCriteria,
      constraints,
      deliverables,
    },
    content: [
      "Subagent task contract",
      `Original assignment:\n${assignment}`,
      section("Objectives", objectives, "OBJ"),
      section("Acceptance criteria", acceptanceCriteria, "AC"),
      section("Constraints", constraints),
      section("Expected deliverables", deliverables, "D"),
      [
        "Final response format:",
        "Contract status: COMPLETE, PARTIAL, or BLOCKED.",
        "Acceptance criteria: report every AC-N as PASS, FAIL, or NOT VERIFIED, with direct evidence.",
        "Evidence: list checks or observations and their outcomes.",
        "Expected deliverables: identify every D-N and its location or summary.",
        "Unresolved: write none or list the remaining items.",
      ].join("\n"),
    ].join("\n\n"),
  };
}

function assistantMessageText(message) {
  if (!isRecord(message) || message.role !== "assistant") return "";
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter((block) => isRecord(block) && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

export function finalAssistantText(event) {
  const context = isRecord(event.context) ? event.context : {};
  for (const messages of [context.pendingMessages, context.contextMessages, context.llmMessages]) {
    if (!Array.isArray(messages)) continue;
    for (let index = messages.length - 1; index >= 0; index--) {
      const text = assistantMessageText(messages[index]);
      if (text.trim().length > 0) return text;
    }
  }
  return "";
}

function validateTaskOutput(contract, output) {
  const issues = [];
  const status = /(?:^|\n)\s*contract status\s*:\s*(complete|partial|blocked)\b/i.exec(output)?.[1]?.toLowerCase();
  if (status === undefined) issues.push({ code: "contract_status_missing" });
  for (const [index] of contract.acceptanceCriteria.entries()) {
    const match = new RegExp(`(?:^|\\n)\\s*AC-${index + 1}\\s*:\\s*(PASS|FAIL|NOT\\s+VERIFIED)\\b`, "i").exec(output);
    if (match === null) issues.push({ code: "acceptance_result_missing", criterion: index + 1 });
    else if (status === "complete" && match[1].toUpperCase() !== "PASS") {
      issues.push({ code: "acceptance_criterion_not_passed", criterion: index + 1 });
    }
  }
  for (const [index] of contract.deliverables.entries()) {
    if (!new RegExp(`\\bD-${index + 1}\\s*:`).test(output)) {
      issues.push({ code: "deliverable_missing", deliverable: index + 1 });
    }
  }
  if (!/(?:^|\n)\s*evidence\s*:\s*\n?\s*[-\w]/i.test(output)) issues.push({ code: "evidence_missing" });
  if (!/(?:^|\n)\s*unresolved\s*:\s*\S/i.test(output)) issues.push({ code: "unresolved_section_missing" });
  return { status: issues.length === 0 ? "valid" : "invalid", completionStatus: status, issues };
}

function validationEntry(details, content) {
  return {
    type: "custom_message",
    customType: "omo-webchat.hook",
    content,
    display: false,
    details,
  };
}

export function contractValidationBeforeSettle(owner, event) {
  if (owner.contractValidationOptions === undefined || owner.taskContract === undefined
    || event.outcome !== "completed") return undefined;
  const output = finalAssistantText(event);
  const validation = validateTaskOutput(owner.taskContract, output);
  const details = {
    hookId: "contract-validation",
    ...validation,
    taskId: owner.taskId,
    parentSessionId: owner.parentSessionId,
    attempts: owner.contractValidationAttempts ?? 0,
  };
  if (validation.status === "valid") {
    return { entries: [validationEntry(details, "Subagent output satisfies the task contract.") ] };
  }
  const configuredRetries = owner.contractValidationOptions.maxCorrections;
  const maxCorrections = Number.isSafeInteger(configuredRetries)
    ? Math.max(0, Math.min(configuredRetries, 2))
    : 1;
  const attempts = owner.contractValidationAttempts ?? 0;
  owner.contractValidationAttempts = attempts + 1;
  details.attempts = owner.contractValidationAttempts;
  const missing = validation.issues.map((issue) => {
    if (issue.criterion !== undefined) return `AC-${issue.criterion}`;
    if (issue.deliverable !== undefined) return `D-${issue.deliverable}`;
    return issue.code.replaceAll("_", " ");
  }).join(", ");
  const content = `Contract validation found missing or incomplete items: ${missing}. Return the required contract status, each acceptance result, evidence, deliverables, and unresolved items.`;
  return {
    continue: attempts < maxCorrections,
    entries: [validationEntry(details, content)],
  };
}

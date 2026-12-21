import { randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const COST_DIRECTORY_SEGMENTS = [".omo", "webchat", "costs"];
const COST_RECORD_BYTES_LIMIT = 64 * 1024;
const COST_RECORD_COUNT_LIMIT = 256;

function modelIdentity(model) {
  const provider = typeof model?.provider === "string" ? model.provider : "unknown";
  const id = typeof model?.id === "string" ? model.id : "unknown";
  return { provider, id, model: `${provider}/${id}` };
}

function amount(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function usageState() {
  return {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reportedCostUsd: 0,
    costMessages: 0,
    messageCount: 0,
    models: new Map(),
  };
}

export function recordSessionUsage(owner, event) {
  if (owner.costReportOptions === undefined) return;
  const message = isRecord(event) && isRecord(event.message) ? event.message : undefined;
  const usage = message !== undefined && isRecord(message.usage) ? message.usage : undefined;
  if (usage === undefined) return;
  owner.sessionUsage ??= usageState();
  const current = owner.sessionUsage;
  const inputTokens = amount(usage.input);
  const outputTokens = amount(usage.output);
  const cacheReadTokens = amount(usage.cacheRead);
  const cacheWriteTokens = amount(usage.cacheWrite);
  const totalTokens = typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens)
    ? amount(usage.totalTokens)
    : inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  const cost = isRecord(usage.cost) && typeof usage.cost.total === "number"
    && Number.isFinite(usage.cost.total) && usage.cost.total >= 0
    ? usage.cost.total
    : undefined;
  const reportedModel = typeof message.provider === "string" && typeof message.model === "string"
    ? { provider: message.provider, id: message.model }
    : owner.currentModel;
  const identity = modelIdentity(reportedModel);
  const model = current.models.get(identity.model) ?? {
    ...identity,
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reportedCostUsd: 0,
    costMessages: 0,
    messageCount: 0,
  };
  current.totalTokens += totalTokens;
  current.inputTokens += inputTokens;
  current.outputTokens += outputTokens;
  current.cacheReadTokens += cacheReadTokens;
  current.cacheWriteTokens += cacheWriteTokens;
  current.messageCount++;
  model.totalTokens += totalTokens;
  model.inputTokens += inputTokens;
  model.outputTokens += outputTokens;
  model.cacheReadTokens += cacheReadTokens;
  model.cacheWriteTokens += cacheWriteTokens;
  model.messageCount++;
  if (cost !== undefined) {
    current.reportedCostUsd += cost;
    current.costMessages++;
    model.reportedCostUsd += cost;
    model.costMessages++;
  }
  current.models.set(identity.model, model);
}

function normalizedUsage(value) {
  const record = isRecord(value) ? value : usageState();
  return {
    totalTokens: amount(record.totalTokens),
    inputTokens: amount(record.inputTokens),
    outputTokens: amount(record.outputTokens),
    cacheReadTokens: amount(record.cacheReadTokens),
    cacheWriteTokens: amount(record.cacheWriteTokens),
    reportedCostUsd: amount(record.reportedCostUsd),
    costMessages: amount(record.costMessages),
    messageCount: amount(record.messageCount),
  };
}

function usageCostStatus(usage) {
  if (usage.messageCount === 0) return "unreported";
  return usage.costMessages === usage.messageCount ? "reported" : "partial";
}

function modelRows(value) {
  if (value instanceof Map) return [...value.values()].map((model) => ({ ...model }));
  return [];
}

function addUsage(target, source) {
  for (const key of ["totalTokens", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "reportedCostUsd", "costMessages", "messageCount"]) {
    target[key] = amount(target[key]) + amount(source?.[key]);
  }
}

function addModels(target, source) {
  for (const entry of source ?? []) {
    if (!isRecord(entry) || typeof entry.model !== "string") continue;
    const current = target.get(entry.model) ?? {
      provider: entry.provider,
      id: entry.id,
      model: entry.model,
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reportedCostUsd: 0,
      costMessages: 0,
      messageCount: 0,
    };
    addUsage(current, entry);
    target.set(entry.model, current);
  }
}

function roundCost(value) {
  return Math.round(amount(value) * 1e8) / 1e8;
}

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function isAbsolute(path) {
  return path.startsWith(sep);
}

async function childCostRecords(projectRoot, rootSessionId, startedAtMs) {
  const root = await realpath(projectRoot);
  const directoryPath = join(root, ...COST_DIRECTORY_SEGMENTS);
  let directory;
  try {
    directory = await realpath(directoryPath);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return [];
    if (isRecord(error) && error.code === "EACCES") return [];
    throw error;
  }
  if (!within(root, directory)) return [];
  const directoryInfo = await lstat(directoryPath);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const records = [];
  for (const entry of entries.slice(0, COST_RECORD_COUNT_LIMIT)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > COST_RECORD_BYTES_LIMIT) continue;
    const file = await open(path, "r");
    try {
      const content = Buffer.alloc(COST_RECORD_BYTES_LIMIT + 1);
      const { bytesRead } = await file.read(content, 0, content.length, 0);
      if (bytesRead > COST_RECORD_BYTES_LIMIT) continue;
      let record;
      try {
        record = JSON.parse(content.subarray(0, bytesRead).toString("utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
      if (isRecord(record) && record.rootSessionId === rootSessionId && record.sessionId !== rootSessionId
        && Number.isFinite(record.startedAtMs) && record.startedAtMs >= startedAtMs) records.push(record);
    } finally {
      await file.close();
    }
  }
  return records;
}

async function saveCostRecord(projectRoot, sessionId, record) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: COST_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temporary, destination);
    return {
      status: "saved",
      path: relative(state.root, destination).replaceAll("\\", "/"),
    };
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export async function costReportBeforeShutdown(owner) {
  if (owner.costReportOptions === undefined || typeof owner.sessionId !== "string"
    || typeof owner.cwd !== "string") return undefined;
  const startedAtMs = Number.isFinite(owner.sessionStartedAtMs) ? owner.sessionStartedAtMs : Date.now();
  const endedAtMs = Date.now();
  const sessionUsage = normalizedUsage(owner.sessionUsage);
  const sessionModels = modelRows(owner.sessionUsage?.models);
  const sessionRecord = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId: owner.rootSessionId ?? owner.sessionId,
    ...(owner.parentSessionId === undefined ? {} : { parentSessionId: owner.parentSessionId }),
    ...(owner.taskId === undefined ? {} : { taskId: owner.taskId }),
    startedAtMs,
    endedAtMs,
    elapsedMs: Math.max(0, endedAtMs - startedAtMs),
    usage: {
      ...sessionUsage,
      reportedCostUsd: roundCost(sessionUsage.reportedCostUsd),
      costStatus: usageCostStatus(sessionUsage),
    },
    models: sessionModels,
  };
  const projectRoot = projectRootForTaskSession(owner.cwd);
  if (owner.parentSessionId !== undefined) {
    let saved;
    try {
      saved = await saveCostRecord(projectRoot, owner.sessionId, sessionRecord);
    } catch (error) {
      if (!isRecord(error) || typeof error.code !== "string") throw error;
      saved = { status: "failed" };
    }
    owner.costReport = {
      status: saved.status,
      ...sessionRecord,
      ...(saved.path === undefined ? {} : { path: saved.path }),
    };
    return owner.costReport;
  }

  let children = [];
  try {
    children = await childCostRecords(projectRoot, owner.sessionId, startedAtMs);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
  }
  const usage = { ...sessionUsage };
  const models = new Map();
  addModels(models, sessionModels);
  let childExecutionMs = 0;
  for (const child of children) {
    addUsage(usage, child.usage);
    addModels(models, child.models);
    childExecutionMs += amount(child.elapsedMs);
  }
  const report = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId: owner.sessionId,
    status: "reported",
    startedAtMs,
    endedAtMs,
    sessionElapsedMs: Math.max(0, endedAtMs - startedAtMs),
    childExecutionMs,
    aggregateExecutionMs: Math.max(0, endedAtMs - startedAtMs) + childExecutionMs,
    usage: {
      ...usage,
      reportedCostUsd: roundCost(usage.reportedCostUsd),
      costStatus: usageCostStatus(usage),
    },
    models: [...models.values()]
      .map((model) => ({ ...model, reportedCostUsd: roundCost(model.reportedCostUsd) }))
      .sort((left, right) => left.model.localeCompare(right.model)),
    childSessions: children.map((child) => ({
      sessionId: child.sessionId,
      taskId: child.taskId,
      elapsedMs: child.elapsedMs,
      totalTokens: child.usage?.totalTokens ?? 0,
      reportedCostUsd: child.usage?.reportedCostUsd ?? 0,
    })),
    issues: usage.costMessages === usage.messageCount || usage.messageCount === 0
      ? []
      : [{ code: "usage_cost_not_reported_for_every_message" }],
    reportedAt: new Date().toISOString(),
  };
  if (report.issues.length > 0) report.status = "partial";
  try {
    const saved = await saveCostRecord(projectRoot, owner.sessionId, report);
    owner.costReport = {
      status: saved.status === "saved" ? report.issues.length === 0 ? "reported" : "partial" : "partial",
      ...(saved.path === undefined ? {} : { path: saved.path }),
      sessionId: owner.sessionId,
      totalTokens: usage.totalTokens,
      reportedCostUsd: roundCost(usage.reportedCostUsd),
      childSessions: children.length,
      elapsedMs: Math.max(0, endedAtMs - startedAtMs),
    };
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    owner.costReport = {
      status: "partial",
      sessionId: owner.sessionId,
      totalTokens: usage.totalTokens,
      reportedCostUsd: roundCost(usage.reportedCostUsd),
      childSessions: children.length,
      issues: [{ code: "cost_report_save_failed" }],
    };
  }
  return owner.costReport;
}

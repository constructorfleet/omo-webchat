import { createHash, randomUUID } from "node:crypto";
import { link, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  projectRootForSession,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";

const LEASE_DIRECTORY_SEGMENTS = [".omo", "webchat", "leases"];
const MAX_RESOURCES = 32;
const RESOURCE_NAME_LIMIT = 256;
const leasesByOwner = new WeakMap();

function configuredResources(options) {
  if (options.resources === undefined) return { configured: false, resources: [], issues: [] };
  if (!Array.isArray(options.resources) || options.resources.length > MAX_RESOURCES) {
    return { configured: true, resources: [], issues: [{ code: "lease_resources_invalid" }] };
  }
  const issues = [];
  const resources = [];
  for (const value of options.resources) {
    if (typeof value !== "string" || value.trim().length === 0 || value.length > RESOURCE_NAME_LIMIT
      || /[\u0000-\u001F\u007F]/.test(value)) {
      issues.push({ code: "lease_resource_invalid" });
      continue;
    }
    resources.push(value.trim());
  }
  return { configured: true, resources: [...new Set(resources)], issues };
}

function resourceHash(resource) {
  return createHash("sha256").update(resource).digest("hex");
}

async function releaseLease(directory, hash, sessionId) {
  const path = join(directory, `${hash}.json`);
  let record;
  try {
    record = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return false;
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  if (isRecord(record) && record.version === 1 && record.sessionId === sessionId
    && record.resourceHash === hash) {
    try {
      await unlink(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return false;
      throw error;
    }
    return true;
  }
  return false;
}

async function acquireLease(directory, resource, sessionId, rootSessionId) {
  const hash = resourceHash(resource);
  const path = join(directory, `${hash}.json`);
  const temporary = join(directory, `.${hash}.${randomUUID()}.tmp`);
  const record = {
    version: 1,
    resourceHash: hash,
    sessionId,
    rootSessionId,
    acquiredAt: new Date().toISOString(),
  };
  try {
    await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o660 });
    try {
      await link(temporary, path);
      return { resource, resourceHash: hash, status: "acquired" };
    } catch (error) {
      if (!isRecord(error) || error.code !== "EEXIST") throw error;
      let existing;
      try {
        existing = JSON.parse(await readFile(path, "utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) return { resource, resourceHash: hash, status: "invalid" };
        if (isRecord(error) && error.code === "ENOENT") return { resource, resourceHash: hash, status: "unavailable" };
        throw error;
      }
      if (!isRecord(existing) || existing.version !== 1 || existing.resourceHash !== hash
        || typeof existing.sessionId !== "string") {
        return { resource, resourceHash: hash, status: "invalid" };
      }
      return {
        resource,
        resourceHash: hash,
        status: existing.sessionId === sessionId ? "held" : "blocked",
      };
    }
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export function resetTaskLease(owner) {
  leasesByOwner.delete(owner);
}

export async function releaseTaskLease(owner) {
  const state = leasesByOwner.get(owner);
  leasesByOwner.delete(owner);
  if (state === undefined || !Array.isArray(state.leases) || state.leases.length === 0) {
    return { status: "skipped", count: 0 };
  }
  let count = 0;
  const issues = [];
  for (const lease of state.leases) {
    try {
      if (await releaseLease(state.directory, lease.resourceHash, state.sessionId)) count++;
    } catch (error) {
      if (!isRecord(error) || typeof error.code !== "string") throw error;
      issues.push({ code: "lease_release_failed", resourceHash: lease.resourceHash });
    }
  }
  return { status: issues.length > 0 ? "partial" : "released", count, issues };
}

export async function taskLease({ owner, cwd, sessionId, options }) {
  const configured = configuredResources(options);
  if (!configured.configured) {
    return { details: { hookId: "task-lease", status: "skipped", resources: [], issues: [] }, content: "" };
  }
  if (configured.issues.length > 0) {
    leasesByOwner.set(owner, { blocked: true });
    return {
      details: {
        hookId: "task-lease",
        status: "blocked",
        resources: [],
        issues: configured.issues,
      },
      content: "Task lease configuration is invalid. Correct the resource list before starting work.",
    };
  }
  if (configured.resources.length === 0) {
    return { details: { hookId: "task-lease", status: "skipped", resources: [], issues: [] }, content: "" };
  }
  if (typeof sessionId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(sessionId)) {
    leasesByOwner.set(owner, { blocked: true });
    return {
      details: {
        hookId: "task-lease",
        status: "blocked",
        resources: [],
        issues: [{ code: "lease_session_id_invalid" }],
      },
      content: "Task leases could not be acquired because the session identifier is invalid.",
    };
  }
  const state = await ensureProjectStateDirectory({
    projectRoot: projectRootForSession(cwd),
    segments: LEASE_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o770],
  });
  if (state === undefined) {
    leasesByOwner.set(owner, { blocked: true });
    return {
      details: {
        hookId: "task-lease",
        status: "blocked",
        resources: [],
        issues: [{ code: "lease_store_path_rejected" }],
      },
      content: "Task leases could not be acquired because the project lease store is not a safe directory.",
    };
  }

  const acquired = [];
  const resources = [];
  const issues = [];
  const rootSessionId = typeof owner.rootSessionId === "string" ? owner.rootSessionId : sessionId;
  for (const resource of configured.resources) {
    let lease;
    try {
      lease = await acquireLease(state.directory, resource, sessionId, rootSessionId);
    } catch (error) {
      if (!isRecord(error) || typeof error.code !== "string") throw error;
      lease = { resource, resourceHash: resourceHash(resource), status: "unavailable" };
      issues.push({ code: "lease_store_unavailable", resource: redactContext(resource).slice(0, 128) });
    }
    resources.push({
      resource: redactContext(resource).slice(0, 128),
      resourceHash: lease.resourceHash,
      status: lease.status,
    });
    if (lease.status === "acquired" || lease.status === "held") {
      acquired.push(lease);
      continue;
    }
    issues.push({
      code: lease.status === "invalid" ? "lease_record_invalid" : "lease_conflict",
      resource: redactContext(resource).slice(0, 128),
    });
    break;
  }

  const blocked = issues.length > 0;
  if (blocked) {
    for (const lease of acquired) {
      if (lease.status === "acquired") await releaseLease(state.directory, lease.resourceHash, sessionId);
    }
    for (const lease of resources) {
      if (lease.status === "acquired") lease.status = "rolled_back";
    }
  }
  leasesByOwner.set(owner, {
    blocked,
    ...(blocked ? {} : {
      directory: state.directory,
      sessionId,
      leases: acquired,
    }),
  });
  const details = {
    hookId: "task-lease",
    status: blocked ? "blocked" : "acquired",
    sessionId,
    resources,
    issues,
  };
  return {
    details,
    content: blocked
      ? "Task leases could not be acquired for every configured resource; resolve the conflicts before making project changes."
      : `Task leases acquired for ${resources.length} project resource(s).`,
  };
}

export function taskLeaseToolCall(owner) {
  return leasesByOwner.get(owner)?.blocked === true
    ? { block: true, reason: "task-lease could not acquire every configured project resource" }
    : undefined;
}

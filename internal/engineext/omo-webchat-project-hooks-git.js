import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  projectRootForSession,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { approvalGateAllows } from "./omo-webchat-project-hooks-approval.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const GIT_FINALIZE_DIRECTORY_SEGMENTS = [".omo", "webchat", "git-finalize"];
const MAX_COMMIT_PATHS = 64;
const MAX_COMMIT_MESSAGE_LENGTH = 256;
const MAX_PULL_REQUEST_BODY_LENGTH = 8 * 1024;
const COMMAND_TIMEOUT_MS = 60_000;
const MAX_COMMAND_OUTPUT_BYTES = 4 * 1024;
const GIT_ENVIRONMENT = { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };

function cleanText(value, limit) {
  return typeof value === "string" ? redactContext(value).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, limit) : "";
}

function validatedPaths(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COMMIT_PATHS) return undefined;
  const paths = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0 || item.length > 512
      || item.includes("\\") || item.startsWith("/") || /^[a-z]:/i.test(item)) return undefined;
    const path = item.trim().replace(/\/+$/, "");
    const segments = path.split("/");
    if (segments.some((segment) => segment.length === 0 || segment === ".." || segment === ".")
      && path !== ".") return undefined;
    paths.push(path);
  }
  return [...new Set(paths)];
}

async function autoCommitPaths(cwd, signal) {
  const result = await runProjectCommand({
    command: "git",
    args: ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"],
    cwd,
    timeoutMs: COMMAND_TIMEOUT_MS,
    maxOutputBytes: 1024 * 1024,
    rawOutput: true,
    environment: GIT_ENVIRONMENT,
    signal,
  });
  if (result.status !== "passed" || result.truncated) return { status: "unavailable", paths: [] };
  const entries = (result.rawOutput ?? Buffer.alloc(0)).toString("utf8").split("\0")
    .filter((entry) => entry.length >= 4);
  if (entries.length > 256) return { status: "limited", paths: [] };
  return {
    status: "captured",
    paths: entries.map((entry) => entry.slice(3))
      .filter((path) => path !== ".omo" && !path.startsWith(".omo/")
        && path !== ".senpi" && !path.startsWith(".senpi/")),
  };
}

function overlapsInitialPath(path, initialPath) {
  return path === "." || initialPath === path || initialPath.startsWith(`${path}/`) || path.startsWith(`${initialPath}/`);
}

async function command(command, args, cwd, signal) {
  return runProjectCommand({
    command,
    args,
    cwd,
    timeoutMs: COMMAND_TIMEOUT_MS,
    maxOutputBytes: MAX_COMMAND_OUTPUT_BYTES,
    environment: GIT_ENVIRONMENT,
    signal,
  });
}

function resultView(result) {
  return {
    status: result.status,
    ...(Number.isSafeInteger(result.exitCode) ? { exitCode: result.exitCode } : {}),
    output: result.output,
    truncated: result.truncated,
  };
}

function defaultCommitMessage(owner) {
  const summary = owner.lastAssistantResponse?.split(/\r?\n/)
    .map((line) => cleanText(line.replace(/^\s*(?:summary|outcome|contract status)\s*:\s*/i, ""), MAX_COMMIT_MESSAGE_LENGTH))
    .find((line) => line.length > 0);
  return cleanText(summary ?? `Finalize ${owner.sessionId}`, MAX_COMMIT_MESSAGE_LENGTH);
}

async function saveResult(projectRoot, sessionId, report) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: GIT_FINALIZE_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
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

async function finishReport(owner, projectRoot, report) {
  let saved;
  try {
    saved = await saveResult(projectRoot, owner.sessionId, report);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.gitFinalize = {
    status: saved.status === "saved" ? report.status : "unavailable",
    ...(saved.path === undefined ? {} : { path: saved.path }),
    branchName: report.branchName,
    commit: report.commit,
    push: report.push,
    pullRequest: report.pullRequest,
    issues: [
      ...report.issues,
      ...(saved.status === "saved" ? [] : [{ code: `git_finalize_report_${saved.status}` }]),
    ],
  };
  return owner.gitFinalize;
}

export async function gitFinalizeBeforeShutdown(owner) {
  const options = owner.gitFinalizeOptions;
  if (options === undefined || owner.parentSessionId !== undefined || owner.cwd === undefined
    || typeof owner.sessionId !== "string") return undefined;
  const policy = isRecord(options.gitPolicy) ? options.gitPolicy : {};
  const commit = policy.commit === true;
  const push = policy.push === true;
  const openPullRequest = policy.openPullRequest === true;
  const report = {
    version: 1,
    sessionId: owner.sessionId,
    status: "skipped",
    branchName: undefined,
    commit: { status: "skipped" },
    push: { status: "skipped" },
    pullRequest: { status: "skipped" },
    issues: [],
    finalizedAt: new Date().toISOString(),
  };
  const projectRoot = projectRootForSession(owner.cwd);
  if (!commit && !push && !openPullRequest) {
    report.status = "skipped";
    return finishReport(owner, projectRoot, report);
  }
  if (owner.finalQualityGateOptions !== undefined && owner.finalQualityGate?.status !== "passed") {
    report.status = "blocked";
    report.issues.push({ code: "final_quality_gate_not_passed" });
    return finishReport(owner, projectRoot, report);
  }
  if (!approvalGateAllows(owner, "git-finalize")) {
    report.status = "approval-denied";
    report.issues.push({ code: "enterprise_approval_denied" });
    return finishReport(owner, projectRoot, report);
  }
  if (openPullRequest && !push) {
    report.status = "blocked";
    report.issues.push({ code: "pull_request_requires_push" });
    return finishReport(owner, projectRoot, report);
  }
  const topLevel = await command("git", ["rev-parse", "--show-toplevel"], owner.cwd, owner.hookSignal);
  if (topLevel.status !== "passed") {
    report.status = "unavailable";
    report.issues.push({ code: "git_repository_unavailable" });
    return finishReport(owner, projectRoot, report);
  }

  let commitPaths;
  if (commit) {
    if (policy.commitPaths !== undefined) {
      commitPaths = validatedPaths(policy.commitPaths);
      if (commitPaths === undefined) {
        report.status = "blocked";
        report.issues.push({ code: "commit_paths_invalid" });
        return finishReport(owner, projectRoot, report);
      }
      if (owner.gitFinalizeSnapshotStatus !== "captured" && policy.includePreexistingChanges !== true) {
        report.status = "blocked";
        report.issues.push({ code: "git_finalize_baseline_unavailable" });
        return finishReport(owner, projectRoot, report);
      }
      const hasPreexistingChange = (owner.gitFinalizeInitialPaths ?? []).some((entry) =>
        typeof entry.path === "string" && commitPaths.some((path) => overlapsInitialPath(path, entry.path)),
      );
      if ((owner.gitFinalizeSnapshotStatus !== "captured" || hasPreexistingChange)
        && policy.includePreexistingChanges !== true) {
        report.status = "blocked";
        report.issues.push({
          code: owner.gitFinalizeSnapshotStatus !== "captured"
            ? "git_finalize_baseline_unavailable"
            : "commit_path_dirty_at_session_start",
        });
        return finishReport(owner, projectRoot, report);
      }
    } else {
      const isolatedProjectWorktree = projectRoot !== resolve(owner.cwd);
      if (!isolatedProjectWorktree || owner.gitFinalizeSnapshotStatus !== "captured"
        || (owner.gitFinalizeInitialPaths ?? []).length > 0) {
        report.status = "blocked";
        report.issues.push({ code: "commit_paths_required" });
        return finishReport(owner, projectRoot, report);
      }
      const auto = await autoCommitPaths(owner.cwd, owner.hookSignal);
      if (auto.status !== "captured") {
        report.status = "blocked";
        report.issues.push({ code: `auto_commit_paths_${auto.status}` });
        return finishReport(owner, projectRoot, report);
      }
      commitPaths = auto.paths.length > 0 ? auto.paths : [];
    }
    if (commitPaths.length === 0) {
      report.commit.status = "no-changes";
      report.status = push || openPullRequest ? "blocked" : "no-changes";
      if (push || openPullRequest) report.issues.push({ code: "git_finalize_has_no_commit_changes" });
      return finishReport(owner, projectRoot, report);
    }
  }

  const currentBranchResult = await command("git", ["branch", "--show-current"], owner.cwd, owner.hookSignal);
  const currentBranch = currentBranchResult.status === "passed" ? currentBranchResult.output.trim() : "";
  let branchName = typeof policy.branchName === "string" && policy.branchName.trim().length > 0
    ? policy.branchName.trim()
    : commit ? `webchat/${owner.sessionId}` : currentBranch;
  if (push && branchName.length === 0) {
    report.status = "blocked";
    report.issues.push({ code: "push_branch_required" });
    return finishReport(owner, projectRoot, report);
  }
  if (branchName.length > 0) {
    const branchCheck = await command("git", ["check-ref-format", "--branch", branchName], owner.cwd, owner.hookSignal);
    if (branchCheck.status !== "passed") {
      report.status = "blocked";
      report.issues.push({ code: "git_branch_name_invalid" });
      return finishReport(owner, projectRoot, report);
    }
  }
  report.branchName = branchName || undefined;

  if (commit) {
    const addArgs = ["add", "-A", "--", ...commitPaths.map((path) => path === "." ? "." : `:(literal)${path}`)];
    const added = await command("git", addArgs, owner.cwd, owner.hookSignal);
    report.commit.add = resultView(added);
    if (added.status !== "passed") {
      report.status = "failed";
      report.issues.push({ code: "git_stage_failed" });
      return finishReport(owner, projectRoot, report);
    }
    const staged = await command("git", ["diff", "--cached", "--quiet"], owner.cwd, owner.hookSignal);
    if (staged.status === "passed") {
      report.commit.status = "no-changes";
      report.status = push || openPullRequest ? "blocked" : "no-changes";
      if (push || openPullRequest) report.issues.push({ code: "git_finalize_has_no_commit_changes" });
      return finishReport(owner, projectRoot, report);
    }
    if (staged.status !== "failed" || staged.exitCode !== 1) {
      report.commit.check = resultView(staged);
      report.commit.status = "failed";
      report.status = "failed";
      report.issues.push({ code: "git_staged_diff_check_failed" });
      return finishReport(owner, projectRoot, report);
    }
    if (branchName !== currentBranch) {
      const switched = await command("git", ["switch", "-c", branchName], owner.cwd, owner.hookSignal);
      report.commit.branch = resultView(switched);
      if (switched.status !== "passed") {
        report.commit.status = "failed";
        report.status = "failed";
        report.issues.push({ code: "git_branch_create_failed" });
        return finishReport(owner, projectRoot, report);
      }
    }
    const message = cleanText(policy.commitMessage ?? defaultCommitMessage(owner), MAX_COMMIT_MESSAGE_LENGTH);
    if (message.length === 0) {
      report.commit.status = "blocked";
      report.status = "blocked";
      report.issues.push({ code: "git_commit_message_missing" });
      return finishReport(owner, projectRoot, report);
    }
    const committed = await command("git", ["commit", "-m", message], owner.cwd, owner.hookSignal);
    report.commit = {
      status: committed.status === "passed" ? "committed" : "failed",
      message,
      paths: commitPaths,
      result: resultView(committed),
    };
    if (committed.status !== "passed") {
      report.status = "failed";
      report.issues.push({ code: "git_commit_failed" });
      return finishReport(owner, projectRoot, report);
    }
    const commitId = await command("git", ["rev-parse", "HEAD"], owner.cwd, owner.hookSignal);
    if (commitId.status === "passed") report.commit.commitId = commitId.output.trim();
  } else if (branchName !== currentBranch) {
    report.status = "blocked";
    report.issues.push({ code: "git_push_branch_not_current" });
    return finishReport(owner, projectRoot, report);
  }

  if (push) {
    const configuredRemote = policy.remote ?? "origin";
    if (typeof configuredRemote !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(configuredRemote)) {
      report.status = "blocked";
      report.issues.push({ code: "git_remote_invalid" });
      return finishReport(owner, projectRoot, report);
    }
    const remote = configuredRemote;
    const pushed = await command("git", ["push", "--set-upstream", remote, branchName], owner.cwd, owner.hookSignal);
    report.push = {
      status: pushed.status === "passed" ? "pushed" : pushed.status,
      remote,
      result: resultView(pushed),
    };
    if (pushed.status !== "passed") {
      report.status = report.commit.status === "committed" ? "partial" : "failed";
      report.issues.push({ code: "git_push_failed" });
      return finishReport(owner, projectRoot, report);
    }
  }

  if (openPullRequest) {
    const title = cleanText(policy.pullRequestTitle ?? report.commit.message ?? defaultCommitMessage(owner), 256);
    const body = cleanText(policy.pullRequestBody ?? owner.lastAssistantResponse ?? "", MAX_PULL_REQUEST_BODY_LENGTH);
    if (title.length === 0 || body.length === 0) {
      report.status = push ? "partial" : "blocked";
      report.pullRequest.status = "blocked";
      report.issues.push({ code: "pull_request_title_or_body_missing" });
      return finishReport(owner, projectRoot, report);
    }
    const base = typeof policy.baseBranch === "string" && policy.baseBranch.trim().length > 0
      ? policy.baseBranch.trim()
      : "main";
    const validBase = await command("git", ["check-ref-format", "--branch", base], owner.cwd, owner.hookSignal);
    if (validBase.status !== "passed") {
      report.status = push ? "partial" : "blocked";
      report.pullRequest.status = "blocked";
      report.issues.push({ code: "pull_request_base_invalid" });
      return finishReport(owner, projectRoot, report);
    }
    const created = await runProjectCommand({
      command: "gh",
      args: ["pr", "create", "--base", base, "--head", branchName, "--title", title, "--body", body],
      cwd: owner.cwd,
      timeoutMs: COMMAND_TIMEOUT_MS,
      maxOutputBytes: MAX_COMMAND_OUTPUT_BYTES,
      signal: owner.hookSignal,
    });
    report.pullRequest = {
      status: created.status === "passed" ? "created" : created.status,
      title,
      base,
      result: resultView(created),
    };
    if (created.status !== "passed") {
      report.status = push ? "partial" : "failed";
      report.issues.push({ code: "git_pull_request_create_failed" });
      return finishReport(owner, projectRoot, report);
    }
  }

  report.status = openPullRequest ? "pull-request-created" : push ? "pushed" : "committed";
  return finishReport(owner, projectRoot, report);
}

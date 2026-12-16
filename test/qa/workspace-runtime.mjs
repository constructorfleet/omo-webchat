import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  scenario: { type: "string" }, root: { type: "string" }, "evidence-dir": { type: "string" }, "base-url": { type: "string" },
} });
assert.ok(["provisioning", "private-chat-access", "primary-roots", "storage-unbounded", "shared-actor-execution"].includes(values.scenario), "unsupported scenario");
const privateChat = values.scenario === "private-chat-access";
const primaryRoots = values.scenario === "primary-roots";
const storage = values.scenario === "storage-unbounded";
const sharedExecution = values.scenario === "shared-actor-execution";
const application = privateChat || primaryRoots || storage || sharedExecution;
const cwd = fileURLToPath(new URL("../..", import.meta.url));
const boundary = resolve(cwd, "../..");
const root = values.root ?? (sharedExecution ? join(boundary, "q") : application ? process.env.TMPDIR : undefined);
assert.ok(root && values["evidence-dir"], "--root and --evidence-dir are required");
if (application) {
  const base = new URL(values["base-url"]);
  assert.equal(base.protocol, "http:");
  assert.equal(base.hostname, "127.0.0.1");
}
for (const path of [cwd, root, values["evidence-dir"], process.env.HOME, process.env.TMPDIR, process.env.GOCACHE, process.env.GOMODCACHE, process.env.NODE_COMPILE_CACHE]) {
  assert.ok(path && isAbsolute(path), "absolute contained paths required");
  const rel = relative(boundary, path);
  assert.ok(rel && rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel), `outside containment: ${path}`);
}
assert.equal(process.env.NODE_DISABLE_COMPILE_CACHE, "1");
assert.equal(process.env.NODE_OPTIONS, undefined);
mkdirSync(root, { recursive: true });
mkdirSync(values["evidence-dir"], { recursive: true });
const runRoot = mkdtempSync(join(root, `${values.scenario}-`));
const args = sharedExecution
  ? ["test", "-tags=runtimeqa", "./internal/api", "./internal/omorpc", "./internal/wsbridge", "-run", "^(TestRuntimeSharedChatQA|TestRuntimeSharedCheckpointQA|TestRuntimeSharedActorHandoffOnSealedEngines|TestSharedQueuedActionHandoffRunsOnActorEngine|TestSharedHandoffUncertainPromptCannotMigrateAfterRestart|TestSharedRevocation|TestSharedPublication)$", "-count=1", "-json", "-timeout=600s"]
  : storage
  ? ["test", "./internal/workspaceruntime", "./internal/api", "-run", "^TestStorageUsageQA$|^TestStorageUsage_capacity_pressure_is_advisory$|^TestStorageUnavailable", "-count=1", "-json"]
  : primaryRoots
  ? ["test", "-tags=runtimeqa", "./internal/api", "-run", "^TestRuntimePrimaryQA$", "-count=1", "-json", "-timeout=600s"]
  : privateChat
  ? ["test", "./internal/api", "-run", "^TestPrivateChatQA$", "-count=1", "-json"]
  : ["test", "./internal/accounts", "./cmd/omo-webchat-supervisor", "./internal/privhelper", "-run", "^TestRuntimeNamespace|^TestPrivateSessionNamespace|^TestPrivateRuntimeGitInfoAlias$|^TestProjectACLSync|^TestRuntimeFake|^Test_applyACL_(preserves_private_boundaries_when_replaying|refuses_direct_private_targets)$", "-count=1", "-json"];
const prefix = join(values["evidence-dir"], `qa-${values.scenario}-${process.pid}`);
const wireEvidence = `${prefix}-wire`;
if (application) mkdirSync(wireEvidence);
const engineDir = primaryRoots
  ? join(boundary, "build/issue-140/engine/96060aa/final-v2/linux-x64")
  : sharedExecution
  ? join(boundary, "build/issue-140/engine/24a83cca/node21/linux-x64")
  : undefined;
writeFileSync(`${prefix}.command`, JSON.stringify({ cwd, command: "go", args, runRoot }) + "\n");
let status = 1;
try {
  const result = spawnSync("go", args, { cwd, env: {
    ...process.env,
    TMPDIR: sharedExecution ? root : process.env.TMPDIR,
    WORKSPACE_RUNTIME_QA_ROOT: runRoot,
    WORKSPACE_RUNTIME_QA_BASE_URL: values["base-url"],
    WORKSPACE_RUNTIME_QA_EVIDENCE: application ? wireEvidence : undefined,
    WORKSPACE_RUNTIME_ENGINE_DIR: engineDir,
    OMORPC_RUNTIME_QA_ENGINE: sharedExecution ? engineDir : undefined,
    OMORPC_RUNTIME_QA_EVIDENCE: sharedExecution ? wireEvidence : undefined,
    WORKSPACE_RUNTIME_FAKE_MODEL: sharedExecution ? join(cwd, "test/fakemodel/fake-model.mjs") : undefined,
  }, encoding: "utf8", timeout: primaryRoots || sharedExecution ? 660_000 : 180_000, maxBuffer: 16 * 1024 * 1024 });
  writeFileSync(`${prefix}.log`, result.stdout + result.stderr);
  if (result.error) throw result.error;
  status = result.status ?? 1;
  const events = result.stdout.split("\n").filter(Boolean).map(line => JSON.parse(line));
  const required = sharedExecution ? ["TestRuntimeSharedChatQA", "TestRuntimeSharedCheckpointQA", "TestRuntimeSharedCheckpointQA/alice", "TestRuntimeSharedCheckpointQA/bob", "TestRuntimeSharedActorHandoffOnSealedEngines", "TestSharedQueuedActionHandoffRunsOnActorEngine", "TestSharedHandoffUncertainPromptCannotMigrateAfterRestart", "TestSharedRevocation", "TestSharedPublication"] : storage ? ["TestStorageUsageQA", "TestStorageUsageQA/attribution-and-capacity", "TestStorageUsageQA/roles-and-private-details", "TestStorageUsageQA/current-role", "TestStorageUsageQA/unavailable", "TestStorageUsageQA/session-starts-without-quota", "TestStorageUsage_capacity_pressure_is_advisory", "TestStorageUnavailable_preserves_unknown_capacity_and_usage"] : primaryRoots ? ["TestRuntimePrimaryQA", "TestRuntimePrimaryQA/git", "TestRuntimePrimaryQA/non-git", "TestRuntimePrimaryQA/empty", "TestRuntimePrimaryQA/unborn"] : privateChat ? ["TestPrivateChatQA"] : ["TestPrivateRuntimeGitInfoAlias", "TestRuntimeNamespace_provisioning_surface", "TestRuntimeNamespace_replay_surface", "TestPrivateSessionNamespace_keeps_history_when_runtime_generation_changes", "TestRuntimeNamespace_refuses_collision_on_real_socket", "TestRuntimeNamespace_preserves_version_operation_when_runtime_is_provisioned", "TestRuntimeNamespace_preserves_update_dispatch_when_installation_is_unsupported", "TestRuntimeNamespace_excludes_runtime_when_source_is_linked_worktree", "TestRuntimeNamespace_preserves_privacy_when_boundary_is_renamed"];
  if (status === 0) {
    assert.ok(required.every(test => events.some(event => event.Action === "run" && event.Test === test)), "scenario surface assertions did not run");
    assert.ok(required.every(test => events.some(event => event.Action === "pass" && event.Test === test)), "required assertion missing PASS");
    assert.ok(!events.some(event => event.Action === "skip" || event.Action === "fail"), "scenario skipped or failed assertions");
  }
  writeFileSync(`${prefix}.json`, JSON.stringify({ scenario: values.scenario, status, required, prestartedFixture: primaryRoots && process.env.WORKSPACE_RUNTIME_QA_PRESTART === "1", rootTwoUID: "not-run; node20/16 gate", fixtureRoot: runRoot, wireEvidence: application ? wireEvidence : undefined, engineDir, baseURL: values["base-url"] }, null, 2) + "\n");
  process.stdout.write(result.stdout + result.stderr);
} catch (error) {
  status = 1;
  throw error;
} finally {
  rmSync(runRoot, { recursive: true });
  writeFileSync(`${prefix}.exit`, `${status}\n`);
  writeFileSync(`${prefix}.cleanup`, `Removed only owned fixture ${runRoot}; child command completed.\n`);
}
process.exitCode = status;

# Workspace runtime, chat privacy, and recovery

This guide explains where chat work lives, how private and shared chats differ, and how to review or clean retained work. See the [multi-user guide](multi-user.md) for deployment and account setup.

## Choose a chat mode

New chats are isolated by default. An isolated chat is visible and usable only by its owner, even when another person can access the project. Its working tree, task files, evidence, scripts, temporary files, and durable transcript use that owner's private runtime and history paths.

Choose shared workspace mode only when collaborators should work in the project checkout together. Shared chats remain visible to project members with access. Each turn runs through the authenticated actor's own engine and account. The shared conversation is a server-managed projection; it does not make an actor's private history or runtime files part of the shared chat. The project checkout itself is shared, so code and files written there are available to collaborators who have project file access. Shared mode is collaboration, not a sandbox for untrusted project content.

An OIDC development server without multi-user mode still has one engine and one operating-system identity. Use the supported Linux multi-user container when collaborators need separate engine identities and filesystem permissions.

## Runtime and history locations

For a workspace at `<workspace>`, runtime records live below:

```text
<workspace>/.omo/webchat-runtime/v1/<owner-key>/<chat-id>/
  state/
  generations/<generation>/
    repo.git/
    worktrees/primary/
    tmp/
    evidence/
    scripts/
```

`<owner-key>` is `local` in single-user mode and the managed account name plus UID in multi-user mode. Isolated chats run from `worktrees/primary`. Each chat's state, generation, Git, worktree, temporary, evidence, and script directories use private owner permissions. The reserved runtime path is protected from recursive project ACL replay and excluded through the checkout's Git metadata rather than by editing the tracked `.gitignore`.

Durable chat transcripts stay in the account home:

```text
$HOME/.omo/agent/sessions/webchat-private/<owner-key>/<chat-id>/
```

Per-session runtime files can be reclaimed without moving credentials, provider settings, skills, or the durable transcript out of `$HOME`. In shared mode the actor still gets a private runtime and history; its working directory is the shared project root.

The final-v3 engine also creates native `<session>-artifacts` directories beside transcripts in `$HOME`. The Node 17 real-engine check found `eval-*.log` files in those sidecars. Their project-local placement remains unverified and does not meet the full project-local artifact acceptance criterion; retain them with the user's transcript data during backups.

When an isolated runtime is created from a Git workspace, webchat seeds a private bare repository and registered worktree from the source snapshot. The private repository owns its Git objects. The source checkout is not used as the runtime worktree, and managed runtime files are not copied into the source snapshot. For Git workspaces, webchat adds `.omo/` to that checkout's `.git/info/exclude`; it does not edit the tracked `.gitignore` or create a source commit. Non-Git workspaces and repositories without an initial commit use a private baseline as well.

## Retained work and cleanup

Retained work in Settings lists registered generations, their state, age, size, cleanup reason, and retention status. It only offers cleanup when the server can verify the generation and its liveness. A clean terminal generation can be reclaimed automatically after an authoritative completion with no queued work or unfinished child tasks. Clean eligible work can also be reviewed and cleaned from the view.

Dirty or untracked files, commits beyond the private baseline, unmerged child work, active sessions, and unknown liveness are preserved. An active clean session requires an explicit stop-and-discard confirmation. Cleanup checks the preview revision again before it acts; if the state changed, refresh the list and review the new state. Git worktree operations and registered runtime identity checks guard removal. There is no recursive-delete fallback.

Cleaning a verified baseline runtime does not delete the chat or its durable transcript. Reopening that chat creates a new generation while preserving its chat ID, session UUID, transcript path, and task state.

Retired evidence and scripts have a seven-day retention window. Clean failed or abandoned work becomes review-eligible after 30 days. These dates do not make dirty, active, or uncertain work disposable. A restart reconciles the runtime registry and keeps incomplete or mismatched lifecycle records visible for review.

## Storage reporting

My storage in Settings reports a user's home usage. A project owner can open Workspace storage to see shared project files separately from runtime artifacts. Measurements count logical regular-file sizes, skip symbolic links, and count a hard-linked file once. Filesystem capacity is reported separately from usage.

Storage enforcement is `unbounded`. The report and pressure warning do not impose a quota or block session startup. A failed or unsupported measurement is shown as unavailable, not as zero. Operators who need hard limits must configure them at the filesystem or volume layer.

## Install and update the matching engine

The webchat release and its sealed omo/Senpi engine are one release unit. The multi-user container image includes the matching companion and selects it through `CHAT_PI_BINARY`. Image-managed installations retain `TH_MANAGED_BY_IMAGE=1`; the in-place update action is refused with `update_via_image`. Upgrade the container image and keep the state, home, and project volumes together.

For a manual npm or native installation, use the engine companion from the same webchat release, verify its checksum from that release's `checksums.txt`, extract it, and select `engine/bin/omo.js` explicitly with `CHAT_PI_BINARY`. The [npm companion instructions](../npm/cli/README.md) give the supported command. Do not replace it with a separately updated global `omo-ai` package.

[`engine/lock.json`](../engine/lock.json) pins the OMO and Senpi source archives, versions, source commits, toolchain, and carried patch hashes. The release's `engine-release.json` binds the target engine and server archives to their manifests and artifact identity. The builder validates those inputs before creating an engine. Review the repository [`LICENSE`](../LICENSE) and the release's `THIRD_PARTY_NOTICES.md` when redistributing the webchat and companion. The [release guide](releasing.md) describes the package and image pipelines.

The carried patches should be removed only after a pinned upstream release passes the same workspace-root, identity, privacy, recovery, and cleanup tests. Upstream [#16430](https://github.com/code-yeongyu/oh-my-openagent/issues/16430) concerns worktree cleanup, while [#16491](https://github.com/code-yeongyu/oh-my-openagent/issues/16491) reports a concurrent clone/prune race. Those reports cover narrower failure modes than the complete runtime and privacy contract in [omo-webchat #140](https://github.com/constructorfleet/omo-webchat/issues/140).

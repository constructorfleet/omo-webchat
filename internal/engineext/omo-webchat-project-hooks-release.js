import { resetBudget } from "./omo-webchat-project-hooks-budget.js";
import { releaseConflictLocks } from "./omo-webchat-project-hooks-conflicts.js";
import { releaseTaskLease } from "./omo-webchat-project-hooks-lease.js";
import { resetResourceSlots } from "./omo-webchat-project-hooks-reservations.js";

function validationEntry(details, content) {
  return {
    type: "custom_message",
    customType: "omo-webchat.hook",
    content,
    display: false,
    details,
  };
}

export async function resourceReleaseBeforeSettle(owner, event) {
  if (owner.resourceReleaseOptions === undefined || owner.parentSessionId === undefined) return undefined;
  const lease = await releaseTaskLease(owner);
  const released = {
    budget: resetBudget(owner),
    pendingSlots: resetResourceSlots(owner),
    conflictLocks: releaseConflictLocks(owner),
    leases: lease.count,
  };
  const issues = lease.issues ?? [];
  const details = {
    hookId: "resource-release",
    status: issues.length === 0 ? "released" : "partial",
    taskId: owner.taskId,
    sessionId: owner.sessionId,
    released,
    issues,
  };
  return {
    entries: [validationEntry(
      details,
      `Resource release ${details.status}: ${released.leases} lease(s), ${released.pendingSlots} pending slot(s), ${released.conflictLocks} conflict lock(s), budget ${released.budget ? "cleared" : "not reserved"}.`,
    )],
  };
}

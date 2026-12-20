import { basename } from "node:path";
import { isRecord, projectRootForSession, redactContext } from "./omo-webchat-project-hooks-utils.js";
import { requestProjectHttp } from "./omo-webchat-project-http.js";

const NOTIFICATION_KINDS = new Set(["discord", "slack", "webhook"]);

function announcementPayload(kind, sessionId, projectName, model) {
  const details = {
    event: "SessionStart",
    sessionId,
    projectName,
    startedAt: new Date().toISOString(),
    ...(isRecord(model) && typeof model.provider === "string" ? { provider: model.provider } : {}),
    ...(isRecord(model) && typeof model.id === "string" ? { model: model.id } : {}),
  };
  const text = `OmO session ${sessionId} started in ${projectName}${details.provider === undefined ? "" : ` with ${details.provider}/${details.model ?? "selected model"}`}.`;
  if (kind === "slack") return { text };
  if (kind === "discord") return { content: text };
  return details;
}

function loopback(hostname) {
  return hostname === "localhost" || hostname.endsWith(".localhost")
    || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

export async function sessionAnnounce({ cwd, sessionId, context, options, signal }) {
  const projectName = basename(projectRootForSession(cwd));
  const model = context.getModel();
  const result = await sendProjectNotification({
    hookId: "session-announce",
    cwd,
    sessionId,
    options,
    event: "SessionStart",
    payload: announcementPayload(options.notificationTarget?.kind, sessionId, projectName, model),
    signal,
  });
  return {
    details: result.details,
    content: result.details.status === "sent"
      ? "Session announcement sent to the configured notification target."
      : result.details.status === "skipped"
        ? ""
        : "Session announcement could not be delivered; other SessionStart hooks will continue.",
  };
}

export async function sendProjectNotification({ hookId, cwd, sessionId, options, event, payload, signal }) {
  const target = options.notificationTarget;
  if (target === undefined) return { details: { hookId, status: "skipped", event, issues: [] } };
  if (!isRecord(target) || typeof target.kind !== "string" || !NOTIFICATION_KINDS.has(target.kind)
    || typeof target.urlEnv !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(target.urlEnv)) {
    return { details: { hookId, status: "partial", event, issues: [{ code: "notification_target_invalid" }] } };
  }
  const endpoint = process.env[target.urlEnv];
  if (typeof endpoint !== "string" || endpoint.length === 0) {
    return {
      details: {
        hookId,
        status: "partial",
        targetKind: target.kind,
        event,
        issues: [{ code: "notification_endpoint_missing", name: target.urlEnv }],
      },
    };
  }
  let url;
  try {
    url = new URL(endpoint);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return {
      details: {
        hookId,
        status: "partial",
        targetKind: target.kind,
        event,
        issues: [{ code: "notification_endpoint_invalid" }],
      },
    };
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username !== "" || url.password !== ""
    || (url.protocol === "http:" && !loopback(url.hostname) && target.allowInsecure !== true)) {
    return {
      details: {
        hookId,
        status: "partial",
        targetKind: target.kind,
        event,
        issues: [{ code: "notification_endpoint_rejected" }],
      },
    };
  }
  const projectName = basename(projectRootForSession(cwd));
  const timeoutMs = Number.isInteger(options.timeoutMs) ? Math.max(500, Math.min(options.timeoutMs, 5000)) : 2000;
  const response = await requestProjectHttp({
    url,
    method: "POST",
    body: JSON.stringify(payload),
    timeoutMs,
    signal,
  });
  const sent = response.status === "response" && response.statusCode >= 200 && response.statusCode < 300;
  return {
    details: {
      hookId,
      status: sent ? "sent" : "partial",
      targetKind: target.kind,
      event,
      sessionId,
      projectName: redactContext(projectName).slice(0, 128),
      ...(response.status === "response" ? { responseStatus: response.statusCode } : {}),
      issues: sent ? [] : [{
        code: response.status === "timeout"
          ? "notification_timeout"
          : response.status === "cancelled" ? "notification_cancelled" : "notification_unavailable",
      }],
    },
  };
}

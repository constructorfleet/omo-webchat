import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { LoadingStatus } from "../../components/LoadingStatus";
import { ApiError, apiErrorCode } from "../../lib/api";
import { assertNever } from "../../lib/assertNever";
import { useT } from "../../i18n";
import type { AdminProject, AdminUser, AdminUserDelete, AdminUserPatch } from "./admin";
import {
  adminResponseCode,
  adminResponseIds,
  adminUserError,
  deleteAdminUser,
  listAdminProjects,
  listAdminUsers,
  updateAdminUser,
} from "./admin";
import { AdminUserDeleteResolution } from "./AdminUserDeleteResolution";
import type { AdminUserDeleteFlow } from "./AdminUserDeleteResolution";
import { AdminUserRow } from "./AdminUserRow";
import { getOmoVersion, startMultiUserRestart, updateOmo } from "../system/system";
import type { OmoUpdatePolicy, OmoVersion } from "../system/system";
import type { AuthMode } from "../auth/auth";

const UPDATE_POLICY_MESSAGE_KEYS = {
  supervisor: null,
  update_via_image: "admin.omo.managedWarning",
  update_via_webchat_release: "admin.omo.updateViaRelease",
  unsupported: "admin.omo.updateUnsupported",
} as const satisfies Record<OmoUpdatePolicy, string | null>;

export interface AdminUsersPanelProps {
  readonly mode?: AuthMode;
}

export function AdminUsersPanel({ mode = "password" }: AdminUsersPanelProps) {
  const { t, lang } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [users, setUsers] = useState<readonly AdminUser[]>([]);
  const [projects, setProjects] = useState<readonly AdminProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ readonly userId: string; readonly message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [deleteFlow, setDeleteFlow] = useState<AdminUserDeleteFlow | null>(null);
  const [omoVersion, setOmoVersion] = useState<OmoVersion | null>(null);
  const [omoError, setOmoError] = useState<string | null>(null);
  const [omoBusy, setOmoBusy] = useState<"update" | "restart" | null>(null);
  const omoBusyRef = useRef(false);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [restartJobId, setRestartJobId] = useState<string | null>(null);
  const dateFormatter = useMemo(() => new Intl.DateTimeFormat(lang, { dateStyle: "medium" }), [lang]);
  const updatePolicyMessageKey = omoVersion === null
    ? null
    : UPDATE_POLICY_MESSAGE_KEYS[omoVersion.updatePolicy];

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      const [nextUsers, nextProjects] = await Promise.all([
        listAdminUsers(signal),
        listAdminProjects(signal),
      ]);
      if (signal?.aborted) return;
      setUsers(nextUsers);
      setProjects(nextProjects);
    } catch (cause) {
      if (!signal?.aborted && !(cause instanceof DOMException && cause.name === "AbortError")) {
        setLoadError(adminUserError(cause, t));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const loadOmoVersion = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setOmoError(null);
    try {
      const version = await getOmoVersion(signal);
      if (!signal?.aborted) setOmoVersion(version);
    } catch (cause) {
      if (!signal?.aborted && !(cause instanceof DOMException && cause.name === "AbortError")) {
        setOmoError(cause instanceof Error ? cause.message : t("admin.omo.error"));
      }
    }
  }, [t]);

  useEffect(() => {
    const controller = new AbortController();
    void loadOmoVersion(controller.signal);
    return () => controller.abort();
  }, [loadOmoVersion]);

  const updateOmoInstall = async (): Promise<void> => {
    if (omoBusyRef.current || mode !== "multi-user" || !omoVersion?.canUpdate) return;
    const accepted = await confirm({ title: t("admin.omo.confirmTitle"), message: t("admin.omo.confirmMessage"), confirmLabel: t("admin.omo.update"), cancelLabel: t("common.cancel") });
    if (!accepted) return;
    omoBusyRef.current = true; setOmoBusy("update"); setOmoError(null); setUpdateVersion(null);
    try {
      const result = await updateOmo();
      setUpdateVersion(result.version);
      setOmoVersion((current) => current === null ? current : { ...current, version: result.version });
    } catch (cause) {
      const code = apiErrorCode(cause);
      const refusalKey = code === "update_via_image" ? UPDATE_POLICY_MESSAGE_KEYS.update_via_image
        : code === "update_via_webchat_release" ? UPDATE_POLICY_MESSAGE_KEYS.update_via_webchat_release
          : code === "unsupported" ? UPDATE_POLICY_MESSAGE_KEYS.unsupported
            : null;
      setOmoError(refusalKey !== null ? t(refusalKey) : cause instanceof Error ? cause.message : t("admin.omo.error"));
    } finally { omoBusyRef.current = false; setOmoBusy(null); }
  };

  const restartOmoEngine = async (): Promise<void> => {
    if (omoBusyRef.current || updateVersion === null) return;
    omoBusyRef.current = true;
    setOmoBusy("restart");
    setOmoError(null);
    setRestartJobId(null);
    try {
      setRestartJobId(await startMultiUserRestart());
      setUpdateVersion(null);
    } catch (cause) {
      setOmoError(cause instanceof Error ? cause.message : t("admin.omo.error"));
    } finally { omoBusyRef.current = false; setOmoBusy(null); }
  };

  const updateUser = useCallback(async (
    user: AdminUser,
    patch: AdminUserPatch,
  ): Promise<void> => {
    setBusyUserId(user.id);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await updateAdminUser(user.id, patch);
      setUsers((current) => current.map((item) => item.id === user.id ? updated : item));
      setNotice(t("admin.users.updated", { name: user.name }));
    } catch (cause) {
      setActionError({ userId: user.id, message: adminUserError(cause, t) });
    } finally {
      setBusyUserId(null);
    }
  }, [t]);

  const deleteRequest = useCallback(async (
    user: AdminUser,
    request: AdminUserDelete,
  ): Promise<void> => {
    setBusyUserId(user.id);
    setActionError(null);
    setNotice(null);
    try {
      await deleteAdminUser(user.id, request);
      setDeleteFlow(null);
      setUsers((current) => current.map((item) => item.id === user.id ? { ...item, disabled: true } : item));
      setNotice(t("admin.users.deleted", { name: user.name }));
      await load();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409 && adminResponseCode(cause) === "last_owner") {
        setDeleteFlow({
          kind: "owners",
          user,
          projectIds: adminResponseIds(cause, "projectIds"),
          choices: {},
          takeoverToOwners: request.takeoverToOwners === true,
        });
      } else if (cause instanceof ApiError && cause.status === 409 && adminResponseCode(cause) === "owns_chats") {
        if (request.takeoverToOwners === true) {
          setActionError({ userId: user.id, message: t("admin.users.error.takeoverFailed") });
        } else {
          setDeleteFlow({
            kind: "chats",
            user,
            chatCount: adminResponseIds(cause, "chatIds").length,
          });
        }
      } else {
        setActionError({ userId: user.id, message: adminUserError(cause, t) });
      }
    } finally {
      setBusyUserId(null);
    }
  }, [load, t]);

  const beginDelete = useCallback(async (user: AdminUser): Promise<void> => {
    const accepted = await confirm({
      title: t("admin.users.deleteConfirmTitle"),
      message: t("admin.users.deleteConfirmMessage", { name: user.name }),
      confirmLabel: t("admin.users.deleteConfirm"),
      cancelLabel: t("common.cancel"),
      danger: true,
    });
    if (accepted) await deleteRequest(user, {});
  }, [confirm, deleteRequest, t]);

  const resolveDeleteFlow = async (): Promise<void> => {
    if (deleteFlow === null) return;
    switch (deleteFlow.kind) {
      case "chats":
        await deleteRequest(deleteFlow.user, { takeoverToOwners: true });
        return;
      case "owners": {
        if (deleteFlow.projectIds.some((projectId) => deleteFlow.choices[projectId] === undefined)) return;
        const transferTo: Record<string, string> = {};
        let orphan = false;
        for (const projectId of deleteFlow.projectIds) {
          const choice = deleteFlow.choices[projectId];
          if (choice === "orphan") orphan = true;
          else if (choice !== undefined) transferTo[projectId] = choice;
        }
        await deleteRequest(deleteFlow.user, {
          transferTo,
          orphan,
          ...(deleteFlow.takeoverToOwners ? { takeoverToOwners: true } : {}),
        });
        return;
      }
      default:
        return assertNever(deleteFlow);
    }
  };

  return (
    <section className="th-admin-section" aria-labelledby="th-admin-users-title" aria-busy={loading || busyUserId !== null}>
      <header className="th-admin-section-head">
        <h3 id="th-admin-users-title">
          {t("admin.users.title")}
          {users.length > 0 ? <span className="th-admin-count">{users.length}</span> : null}
        </h3>
        <p className="th-admin-description">{t("admin.users.description")}</p>
      </header>
      <section className="th-admin-omo" aria-labelledby="th-admin-omo-title" aria-busy={omoBusy !== null}>
        <div><h4 id="th-admin-omo-title">{t("admin.omo.title")}</h4>
          <p className="th-admin-description">{t("admin.omo.installed", { version: omoVersion?.version ?? "—" })}</p>
          {updatePolicyMessageKey !== null ? <p className="th-admin-description">{t(updatePolicyMessageKey)}</p> : null}
          {updateVersion !== null ? <p className="th-admin-notice" role="status">{t("admin.omo.updated", { version: updateVersion })}</p> : null}
          {restartJobId !== null ? <p className="th-admin-notice" role="status">{t("admin.omo.restartStarted", { jobId: restartJobId })}</p> : null}
          {omoError !== null ? <p className="th-alert th-alert--error" role="alert">{omoError}</p> : null}
        </div>
        {omoVersion === null ? <button className="th-btn th-btn--ghost" type="button" disabled={omoBusy !== null} onClick={() => void loadOmoVersion()}>{t("admin.retry")}</button> : null}
        {mode === "multi-user" && omoVersion?.canUpdate ? <button className="th-btn th-btn--primary" type="button" disabled={omoBusy !== null} onClick={() => void updateOmoInstall()}>{omoBusy === "update" ? t("admin.omo.updating") : t("admin.omo.update")}</button> : null}
        {updateVersion !== null ? <button className="th-btn th-btn--primary" type="button" disabled={omoBusy !== null} onClick={() => void restartOmoEngine()}>{omoBusy === "restart" ? t("admin.omo.restarting") : t("admin.omo.restart")}</button> : null}
      </section>
      {loadError !== null ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{loadError}</span>
          <button className="th-btn th-btn--ghost th-alert-action" type="button" onClick={() => void load()}>
            {t("admin.retry")}
          </button>
        </div>
      ) : null}
      {notice !== null ? <p className="th-admin-notice" role="status">{notice}</p> : null}
      {loading && users.length === 0 ? (
        <LoadingStatus className="th-admin-status">{t("admin.loading")}</LoadingStatus>
      ) : null}
      {!loading && loadError === null && users.length === 0 ? (
        <p className="th-admin-empty">{t("admin.users.empty")}</p>
      ) : null}
      {users.length > 0 ? (
        <ul className="th-admin-user-list">
          {users.map((user) => (
            <AdminUserRow
              key={user.id}
              user={user}
              busy={busyUserId === user.id}
              rowError={actionError?.userId === user.id ? actionError.message : null}
              dateFormatter={dateFormatter}
              onUpdate={updateUser}
              onDelete={beginDelete}
            />
          ))}
        </ul>
      ) : null}
      <AdminUserDeleteResolution
        flow={deleteFlow}
        users={users}
        projects={projects}
        onCancel={() => setDeleteFlow(null)}
          onChoice={(projectId, choice) => setDeleteFlow((current) => {
            if (current === null) return current;
            switch (current.kind) {
              case "chats":
                return current;
              case "owners":
                return { ...current, choices: { ...current.choices, [projectId]: choice } };
              default:
                return assertNever(current);
            }
          })}
        onResolve={() => void resolveDeleteFlow()}
      />
      {confirmDialog}
    </section>
  );
}

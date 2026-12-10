import type { Translate } from "../../i18n";
import { apiErrorCode } from "../../lib/api";

export function toolAuthErrorMessage(error: unknown, t: Translate): string {
  switch (apiErrorCode(error)) {
    case "invalid_credential":
      return t("toolAuth.error.invalidGeneric");
    case "account_not_ready":
      return t("toolAuth.error.accountNotReady");
    case "credential_not_found":
    case "identity_not_found":
      return t("toolAuth.error.notFound");
    case "flow_busy":
      return t("toolAuth.error.busy");
    case "flow_expired":
      return t("toolAuth.error.expired");
    case "tool_auth_unavailable":
      return t("toolAuth.error.unavailable");
    default:
      return t("toolAuth.error.genericUpdate");
  }
}

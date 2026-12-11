import { describe, expect, it } from "vitest";
import type { Translate } from "../../i18n";
import { ApiError } from "../../lib/api";
import { providerErrorMessage } from "./providerErrors";

const t: Translate = (key) => key;

describe("providerErrorMessage", () => {
  it("explains a competing Devin login", () => {
    expect(providerErrorMessage(new ApiError(409, "busy", {
      code: "provider_login_busy",
    }), t)).toBe("providers.loginBusy");
  });

  it("explains an occupied Devin callback port", () => {
    expect(providerErrorMessage(new ApiError(409, "busy", {
      code: "provider_callback_busy",
    }), t)).toBe("providers.callbackBusy");
  });
});

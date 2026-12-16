import { describe, expect, it } from "vitest";
import type { AuthUser } from "../auth/auth";
import { projectTerminalPath, terminalAccess } from "./shell";

function user(mode: AuthUser["mode"], admin: boolean, userId = "u-1"): AuthUser {
  return { userId, admin, mode } as AuthUser;
}

describe("terminalAccess", () => {
  it("gives multi-user admins root, other accounts their own shell, and the account-less local user none", () => {
    expect(terminalAccess(user("multi-user", true))).toBe("root");
    expect(terminalAccess(user("multi-user", true, "local"))).toBe("root");
    expect(terminalAccess(user("multi-user", false))).toBe("user");
    expect(terminalAccess(user("multi-user", false, "local"))).toBe("none");
  });

  it("gives only admins a shell outside multi-user mode", () => {
    expect(terminalAccess(user("password", true))).toBe("user");
    expect(terminalAccess(user("sso-dev", false))).toBe("none");
  });

  it("refuses without a user or without write access to the project", () => {
    expect(terminalAccess(null)).toBe("none");
    expect(terminalAccess(user("multi-user", true), false)).toBe("none");
  });
});

describe("projectTerminalPath", () => {
  it("encodes the workspace id into the route", () => {
    expect(projectTerminalPath("ws/1")).toBe("/api/workspaces/ws%2F1/terminal");
  });
});

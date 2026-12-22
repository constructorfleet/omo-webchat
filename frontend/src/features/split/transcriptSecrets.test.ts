import { describe, expect, it } from "vitest";
import { toolSegment } from "./transcriptCopy";
import { findLikelySecrets } from "./transcriptSecrets";

describe("transcript secret detection", () => {
  it("names the tool block when tool input or output carries a secret", () => {
    expect(findLikelySecrets([
      {
        kind: "tool",
        name: "bash",
        input: '{"command":"export API_KEY=sk-1234567890abcdef1234567890abcdef"}',
        output: "done",
        isError: false,
      },
    ])).toEqual([{ kind: "tool", name: "bash" }]);

    expect(findLikelySecrets([
      toolSegment("read", undefined, "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE", false),
    ])).toEqual([{ kind: "tool", name: "read" }]);
  });

  it("names thinking and message blocks", () => {
    expect(findLikelySecrets([
      { kind: "thinking", text: "Use ghp_1234567890abcdefghijklmnopqrstuvwxyz for auth." },
    ])).toEqual([{ kind: "thinking" }]);

    expect(findLikelySecrets([
      { kind: "markdown", text: "The deploy failed with password=hunter2 in the log." },
    ])).toEqual([{ kind: "message" }]);
  });

  it.each([
    ["OpenAI-style key", "sk-1234567890abcdef1234567890abcdef"],
    ["GitHub token", "ghp_1234567890abcdefghijklmnopqrstuvwxyz"],
    ["AWS access key", "AKIAIOSFODNN7EXAMPLE"],
    ["Slack token", ["xoxb-", "123456789012", "-abcdefghijklmnop"].join("")],
    ["Google API key", "AIzaSyA1234567890abcdefghijklmnopqrstu"],
    ["private key", "-----BEGIN OPENSSH PRIVATE KEY-----\nabc"],
    ["JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature1234567890"],
    ["bearer header", "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345"],
    ["basic header", "Authorization: Basic dXNlcjpwYXNzd29yZA=="],
    ["JSON password field", '{"password":"hunter2"}'],
    ["quoted password with spaces", 'PASSWORD="correct horse battery staple"'],
    ["password assignment", "DB_PASSWORD=hunter2"],
    ["URL credentials", "postgres://admin:hunter2@db.internal/app"],
  ])("flags %s", (_name, secret) => {
    expect(findLikelySecrets([{ kind: "markdown", text: `value: ${secret}` }]))
      .toEqual([{ kind: "message" }]);
  });

  it("leaves ordinary prose, code and placeholders alone", () => {
    expect(findLikelySecrets([
      { kind: "heading", text: "Assistant" },
      { kind: "markdown", text: "The API key is stored in the environment, not in the reply." },
      { kind: "thinking", text: "Check whether the password prompt appears." },
      { kind: "markdown", text: "Set password: redacted or API_KEY=${API_KEY}." },
      { kind: "markdown", text: '{"token": null, "mode": "development"}' },
      { kind: "tool", name: "bash", input: '{"command":"git status"}', output: "clean", isError: false },
    ])).toEqual([]);
  });
});

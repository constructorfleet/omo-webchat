import { describe, expect, it } from "vitest";
import {
  parseToolAuthCatalog,
  parseToolAuthFlow,
  parseToolAuthState,
} from "./toolAuthCatalogParse";

describe("tool authentication catalog parser", () => {
  it("accepts descriptor fields, identities, and prompt steps", () => {
    const tools = parseToolAuthCatalog({
      tools: [{
        descriptor: {
          id: "gcloud",
          available: true,
          methods: [{
            id: "oauth",
            interaction: "interactive",
            fields: [{
              name: "project",
              kind: "text",
              required: true,
              maxBytes: 64,
              options: null,
            }],
            multi: false,
          }],
        },
        state: {
          tool: "gcloud",
          identities: [{
            key: "alice@example.com",
            method: "oauth",
            attributes: { identity: "alice@example.com" },
          }],
        },
      }],
    });
    expect(tools[0]?.descriptor.methods[0]?.fields[0]?.options).toEqual([]);
    expect(tools[0]?.state.identities[0]?.attributes["identity"]).toBe("alice@example.com");

    const flow = parseToolAuthFlow({
      flowId: "flow-1",
      step: {
        kind: "prompt",
        url: "https://accounts.google.com/o/oauth2/auth",
        fields: [{
          name: "code",
          kind: "secret",
          required: true,
          maxBytes: 2048,
          options: null,
        }],
        pollAfterMs: 0,
        expiresAt: "2026-12-10T12:10:00Z",
      },
    });
    expect(flow.step.kind).toBe("prompt");
    expect(flow.step.fields[0]?.kind).toBe("secret");
  });

  it("rejects mismatched tools and non-string identity attributes", () => {
    expect(() => parseToolAuthCatalog({
      tools: [{
        descriptor: { id: "github", available: true, methods: [] },
        state: { tool: "gitea", identities: [] },
      }],
    })).toThrow(TypeError);
    expect(() => parseToolAuthState({
      tool: "github",
      identities: [{
        key: "default",
        method: "token",
        attributes: { configured: true },
      }],
    })).toThrow(TypeError);
  });
});

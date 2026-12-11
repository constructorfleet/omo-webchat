import { describe, expect, it } from "vitest";
import { renderedTurnCopyContent, assistantTurnMarkdown } from "./turnCopy";

describe("assistant turn copy content", () => {
  it("collects only assistant Markdown blocks for source copying", () => {
    const markdown = assistantTurnMarkdown({
      role: "assistant",
      blocks: [
        { kind: "text", text: "First paragraph" },
        { kind: "toolCall", id: "call-1", name: "bash" },
        { kind: "text", text: "Second paragraph" },
      ],
    });

    expect(markdown).toBe("First paragraph\n\nSecond paragraph");
  });

  it("copies rendered prose as plain text and HTML without transcript controls", () => {
    const message = document.createElement("div");
    message.className = "th-chat-msg";
    message.innerHTML = `
      <div class="th-turn-copy-controls"><summary>Copy</summary></div>
      <div class="th-chat-markdown">
        <p>Hello <strong>world</strong></p>
        <div class="th-markdown-code-block">
          <div class="th-markdown-code-controls"><span class="th-copy-control">Copy code</span></div>
          <pre><code>const value = 1;</code></pre>
        </div>
      </div>
      <div class="th-tool">tool output</div>
      <div class="th-chat-thinking">private reasoning</div>
    `;

    const copied = renderedTurnCopyContent(message);

    expect(copied.plainText).toContain("Hello world");
    expect(copied.plainText).toContain("const value = 1;");
    expect(copied.plainText).not.toContain("Copy code");
    expect(copied.plainText).not.toContain("tool output");
    expect(copied.plainText).not.toContain("private reasoning");
    expect(copied.html).toContain("<strong>world</strong>");
    expect(copied.html).toContain("<pre>");
    expect(copied.html).not.toContain("th-copy-control");
    expect(copied.html).not.toContain("tool output");
    expect(copied.html).not.toContain("private reasoning");
  });
});

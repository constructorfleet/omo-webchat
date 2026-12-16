import { describe, expect, it } from "vitest";
import type { UiMessage } from "./chatEntries";
import {
  formatSegments,
  hasCopyableProse,
  messageSegments,
  threadSegments,
  toolSegment,
  type CopyLabels,
} from "./transcriptCopy";

const labels: CopyLabels = {
  user: "You",
  assistant: "Assistant",
  thinking: "Thought",
  input: "Input",
  output: "Output",
  error: "error",
};

const reply: UiMessage = {
  role: "assistant",
  blocks: [
    { kind: "thinking", thinking: "Plan the change." },
    { kind: "text", text: "- Create `.omo/worktrees/issue-55`\n- Add it to `.gitignore`" },
    { kind: "tool", id: "c1", name: "bash", arguments: { command: "echo ```" }, text: "```\nok", isError: true },
    { kind: "image", data: "AAAA", mimeType: "image/png" },
  ],
};

describe("transcript copy", () => {
  it("leaves thinking, tool calls and images out unless they are included", () => {
    const markdown = formatSegments(messageSegments(reply, { thinking: false, tools: false }), "markdown", labels).text;

    expect(markdown).toBe("- Create `.omo/worktrees/issue-55`\n- Add it to `.gitignore`");
  });

  it("writes included thinking and tool calls as disclosures with fences code cannot close", () => {
    const markdown = formatSegments(messageSegments(reply, { thinking: true, tools: true }), "markdown", labels).text;

    expect(markdown).toContain("<summary>Thought</summary>\n\nPlan the change.");
    expect(markdown).toContain("<summary>bash (error)</summary>");
    expect(markdown).toContain('````json\n{\n  "command": "echo ```"\n}\n````');
    expect(markdown).toContain("Output:\n\n````\n```\nok\n````");
  });

  it("renders plain text with list markers and no inline Markdown", () => {
    const text = formatSegments(messageSegments(reply, { thinking: false, tools: false }), "text", labels).text;

    expect(text).toBe("- Create .omo/worktrees/issue-55\n- Add it to .gitignore");
  });

  it("renders HTML that pairs with the same plain text", () => {
    const payload = formatSegments(messageSegments(reply, { thinking: true, tools: false }), "html", labels);

    expect(payload.html).toContain("<code>.omo/worktrees/issue-55</code>");
    expect(payload.html).toContain("<details><summary>Thought</summary><pre>Plan the change.</pre></details>");
    expect(payload.text).toBe("Thought\n\nPlan the change.\n\n- Create .omo/worktrees/issue-55\n- Add it to .gitignore");
  });

  it("escapes tool output in HTML instead of rendering it", () => {
    const payload = formatSegments([toolSegment("read", undefined, "<script>x</script>", false)], "html", labels);

    expect(payload.html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(payload.html).not.toContain("<script>");
  });

  it("heads each speaker once, keeping a reply split by tool rounds under one heading", () => {
    const user: UiMessage = { role: "user", blocks: [{ kind: "text", text: "Ship it" }] };
    const toolRound: UiMessage = { role: "assistant", blocks: [{ kind: "text", text: "Looking." }] };
    const answer: UiMessage = { role: "assistant", blocks: [{ kind: "text", text: "Done." }] };
    const markdown = formatSegments(threadSegments([
      { role: "user", message: user },
      { role: "assistant", message: toolRound },
      { role: "assistant", message: answer },
    ], { thinking: false, tools: false }, labels), "markdown", labels).text;

    expect(markdown).toBe("## You\n\nShip it\n\n## Assistant\n\nLooking.\n\nDone.");
  });

  it("counts only prose as what a turn copy always carries", () => {
    expect(hasCopyableProse(reply)).toBe(true);
    expect(hasCopyableProse({ role: "assistant", blocks: [{ kind: "thinking", thinking: "hm" }] })).toBe(false);
  });
});

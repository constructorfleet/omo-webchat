import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type I18nValue } from "../../i18n";
import type { ChatServerFrame } from "../../lib/chatWs";
import { i18n as identityI18n, renderChatPane } from "./chatPaneTestHarness";

const enI18n: I18nValue = {
	...identityI18n,
	lang: "en",
	t: (key, vars) => translate("en", key, vars),
};

const EXACT_PATH = "/srv/secrets/notes.md";
const REQUESTED_PATH = "../secrets/notes.md";

function externalDirectoryFrame(toolCallId = "call-read-1"): Extract<ChatServerFrame, { readonly type: "approval" }> {
	return {
		type: "approval" as const,
		sessionId: "chat-1",
		id: "permission-1",
		method: "select" as const,
		title: `Permission required: external_directory\n\nDirectory: ${EXACT_PATH}`,
		options: ["Allow once", "Allow always", "Deny", "Deny with feedback"],
		toolCallId,
		permissionRequest: {
			permission: "external_directory",
			patterns: [EXACT_PATH],
			always: ["/srv/secrets/*"],
			target: { kind: "directory", values: [EXACT_PATH] },
			requestedPaths: [REQUESTED_PATH],
			pendingRejectCount: 0,
		},
	};
}

function deliverToolCall(
	deliver: (frame: ChatServerFrame) => void,
	toolCallId = "call-read-1",
	toolName = "read",
	args: Readonly<Record<string, string>> = { path: REQUESTED_PATH },
): void {
	deliver({
		type: "message",
		sessionId: "chat-1",
		message: {
			role: "assistant",
			blocks: [
				{
					kind: "toolCall",
					id: toolCallId,
					name: toolName,
					arguments: args,
				},
			],
		},
	});
}

describe("ChatPane external-directory permission prompt", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		vi.unstubAllGlobals();
	});

	it("reveals the exact requested path from the permission request", () => {
		const { deliver } = renderChatPane(root);
		act(() => {
			deliverToolCall(deliver);
			deliver(externalDirectoryFrame());
		});

		const paths = Array.from(document.querySelectorAll<HTMLElement>(".th-permission-path"));
		expect(paths.map((path) => path.textContent)).toContain(EXACT_PATH);
		expect(paths.map((path) => path.textContent)).toContain(REQUESTED_PATH);
		expect(document.querySelector(".th-question-window-title")?.textContent).not.toContain(
			"Permission required:",
		);
	});

	it("explains why read access is needed and marks it as read access", () => {
		const { deliver } = renderChatPane(root, undefined, enI18n);
		act(() => {
			deliverToolCall(deliver);
			deliver(externalDirectoryFrame());
		});

		expect(document.querySelector(".th-permission-access")?.textContent).toBe("Read access");
		const why = document.querySelector(".th-permission-why")?.textContent ?? "";
		expect(why).toContain("read");
		expect(why).toContain("read from this location outside the workspace");
	});

	it("distinguishes write access from read access", () => {
		const { deliver } = renderChatPane(root, undefined, enI18n);
		act(() => {
			deliverToolCall(deliver, "call-edit-1", "edit", { path: REQUESTED_PATH });
			deliver(externalDirectoryFrame("call-edit-1"));
		});

		expect(document.querySelector(".th-permission-access")?.textContent).toBe("Write access");
		expect(document.querySelector(".th-permission-access")?.getAttribute("data-access")).toBe("write");
		const why = document.querySelector(".th-permission-why")?.textContent ?? "";
		expect(why).toContain("edit");
		expect(why).toContain("write to this location outside the workspace");
	});

	it("shows the command that needs external-directory access", () => {
		const { deliver } = renderChatPane(root, undefined, enI18n);
		const command = "cat /etc/hosts > /tmp/out";
		act(() => {
			deliverToolCall(deliver, "call-bash-1", "bash", { command });
			deliver(externalDirectoryFrame("call-bash-1"));
		});

		expect(document.querySelector(".th-permission-access")?.textContent).toBe("Command access");
		expect(document.querySelector(".th-permission-command")?.textContent).toBe(command);
	});
});

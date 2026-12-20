import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatClientFrame } from "../../lib/chatWs";
import {
	ControlledResizeObserver,
	renderChatPane,
} from "./chatPaneTestHarness";

describe("ChatPane goal resume", () => {
	let container: HTMLDivElement;
	let root: Root;
	let deliver: ReturnType<typeof renderChatPane>["deliver"];
	let sent: ChatClientFrame[];

	beforeEach(() => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		ControlledResizeObserver.instances = [];
		vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise<Response>(() => undefined)),
		);
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		({ deliver, sent } = renderChatPane(root));
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		ControlledResizeObserver.instances = [];
		container.remove();
		vi.unstubAllGlobals();
	});

	it("sends the resume command and waits for the authoritative goal update", () => {
		act(() => {
			deliver({
				type: "chat.goal",
				sessionId: "chat-1",
				goal: {
					objective: "finish the release",
					status: "blocked",
					blockedReason: "waiting for the next turn",
				},
			});
			deliver({
				type: "commands",
				sessionId: "chat-1",
				commands: [{ name: "goal", source: "extension", syntax: "slash" }],
			});
			deliver({ type: "run.started", sessionId: "chat-1" });
		});
		const bar = container.querySelector<HTMLButtonElement>("button.th-goal-bar");
		if (!bar) throw new Error("missing goal bar");
		act(() => bar.click());

		const resume = container.querySelector<HTMLButtonElement>("button.th-goal-resume");
		if (!resume) throw new Error("missing goal resume button");
		act(() => resume.click());

		const chatSends = sent.filter(
			(frame): frame is Extract<ChatClientFrame, { type: "chat.send" }> => frame.type === "chat.send",
		);
		expect(chatSends).toHaveLength(1);
		expect(chatSends[0]).toMatchObject({
			type: "chat.send",
			sessionId: "chat-1",
			run: { kind: "prompt", message: "/goal resume" },
		});
		expect(container.querySelector(".th-activity-chip--error")).not.toBeNull();
		expect(container.querySelector(".th-goal-blocked-reason")).not.toBeNull();

		act(() => {
			deliver({
				type: "chat.goal",
				sessionId: "chat-1",
				goal: { objective: "finish the release", status: "active" },
			});
		});

		expect(container.querySelector(".th-activity-chip--running")).not.toBeNull();
		expect(container.querySelector(".th-goal-blocked-reason")).toBeNull();
	});
});

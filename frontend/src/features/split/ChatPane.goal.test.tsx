import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	ControlledResizeObserver,
	renderChatPane,
} from "./chatPaneTestHarness";

describe("ChatPane goal status", () => {
	let container: HTMLDivElement;
	let root: Root;
	let deliver: ReturnType<typeof renderChatPane>["deliver"];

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
		({ deliver } = renderChatPane(root));
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		ControlledResizeObserver.instances = [];
		container.remove();
		vi.unstubAllGlobals();
	});

	it("clears a stale blocked status when a new turn starts (#214)", () => {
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
		});
		const bar = container.querySelector<HTMLButtonElement>("button.th-goal-bar");
		if (!bar) throw new Error("missing goal bar");
		act(() => bar.click());
		expect(container.querySelector(".th-activity-chip--error")).not.toBeNull();
		expect(container.querySelector(".th-goal-blocked-reason")).not.toBeNull();

		act(() => {
			deliver({ type: "run.started", sessionId: "chat-1" });
		});

		expect(container.querySelector(".th-activity-chip--running")).not.toBeNull();
		expect(container.querySelector(".th-goal-blocked-reason")).toBeNull();
	});
});

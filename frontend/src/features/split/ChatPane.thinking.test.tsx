import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatSession, ControlledResizeObserver, pressKey, renderChatPane, requireElement } from "./chatPaneTestHarness";

describe("ChatPane thinking level selector", () => {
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

  function trigger(): HTMLButtonElement {
    return requireElement(container.querySelector<HTMLButtonElement>(".th-model-picker-btn"), "model trigger");
  }

  function thinking(): HTMLSelectElement {
    return requireElement(container.querySelector<HTMLSelectElement>(".th-thinking-picker-select"), "thinking control");
  }

  function offered(): string[] {
    return Array.from(thinking().options).filter(option => !option.disabled).map(option => option.value);
  }

  function choose(level: string): void {
    const select = thinking();
    select.value = level;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it("keeps separate model and thinking controls in the footer below the input at every pane width", () => {
    // Given a catalog and authoritative high state.
    vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
    const { deliver } = renderChatPane(root, chatSession);
    const pane = requireElement(container.querySelector(".th-chat-pane"), "pane");
    const observer = requireElement(ControlledResizeObserver.instances.find(item => item.targets.has(pane)), "observer");
    act(() => {
      deliver({ type: "models", sessionId: "chat-1", models: [{ provider: "openai", modelId: "gpt-5", name: "GPT-5" }] });
      deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
        model: { provider: "openai", modelId: "gpt-5" }, thinkingLevel: "high" });
    });
    const input = requireElement(container.querySelector("textarea"), "composer input");
    for (const width of [375, 800, 390]) {
      // When the same pane crosses the compact boundary.
      const entry: ResizeObserverEntry = { target: pane, contentRect: new DOMRect(0, 0, width, 740),
        borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] };
      act(() => observer.callback([entry], { observe() {}, unobserve() {}, disconnect() {} }));
      // Then each control has its own name and state, after the input.
      expect(container.querySelectorAll(".th-model-picker-btn")).toHaveLength(1);
      expect(container.querySelectorAll(".th-thinking-picker-select")).toHaveLength(1);
      for (const control of [trigger(), thinking()]) {
        expect(control.closest(".th-chat-composer-controls")?.closest(".th-chat-input-inner")).not.toBeNull();
        expect(control.closest(".th-chat-controls")).toBeNull();
        expect(control.closest(".th-termhead")).toBeNull();
        expect(input.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      }
      expect(trigger().textContent).toContain("GPT-5");
      expect(trigger().textContent).not.toContain("high");
      expect(trigger().getAttribute("aria-label")).toBe("chat.model: GPT-5");
      expect(thinking().getAttribute("aria-label")).toBe("chat.thinkingLevel");
      expect(thinking().value).toBe("high");
    }
  });

  it.each(["loading", "empty", "failed"])("offers every level without selecting off when the catalog is %s", catalogState => {
    // Given no reported reasoning value and an unavailable catalog.
    const { deliver, sent } = renderChatPane(root, chatSession);
    act(() => {
      deliver({ type: "ready", sessionId: "chat-1", piSessionId: "pi-1", resumed: true });
      if (catalogState === "empty") deliver({ type: "models", sessionId: "chat-1", models: [] });
      if (catalogState === "failed") deliver({ type: "error", sessionId: "chat-1", code: "provider_error",
        command: "get_available_models", message: "catalog unavailable" });
    });
    // Then every level is offered without a fabricated selection or request.
    expect(offered()).toEqual(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
    expect(thinking().value).toBe("");
    expect(thinking().disabled).toBe(false);
    expect(sent.filter(frame => frame.type === "chat.set")).toEqual([]);
  });

  it("preserves reported identity, high and focus when the catalog arrives", () => {
    // Given a known model and high reasoning before catalog hydration.
    const { deliver, sent } = renderChatPane(root, chatSession);
    act(() => deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
      model: { provider: "openai", modelId: "gpt-5" }, thinkingLevel: "high" }));
    expect(trigger().textContent).toContain("openai/gpt-5");
    const select = thinking();
    act(() => select.focus());
    // When the catalog arrives.
    act(() => deliver({ type: "models", sessionId: "chat-1",
      models: [{ provider: "openai", modelId: "gpt-5", name: "GPT-5" }] }));
    // Then state and focus survive without implicit changes.
    expect(trigger().textContent).toContain("GPT-5");
    expect(thinking()).toBe(select);
    expect(select.value).toBe("high");
    expect(document.activeElement).toBe(select);
    expect(sent.filter(frame => frame.type === "chat.set")).toEqual([]);
  });

  it("retains authoritative ultra as a visible selected level without a catalog", () => {
    // Given an unknown but authoritative level.
    const { deliver, sent } = renderChatPane(root, chatSession);
    act(() => deliver({ type: "state", sessionId: "chat-1", isStreaming: false,
      isCompacting: false, thinkingLevel: "ultra" }));
    // Then ultra is selected instead of normalizing to a known level.
    expect(thinking().value).toBe("ultra");
    expect(offered()).toContain("ultra");
    expect(sent.filter(frame => frame.type === "chat.set")).toEqual([]);
  });

  it.each(["off", "minimal", "low", "medium", "high", "xhigh", "max"])("sends exactly one explicit %s change", chosen => {
    // Given the footer control without a catalog.
    const { sent } = renderChatPane(root, chatSession);
    // When choosing an offered level.
    act(() => choose(chosen));
    // Then the exact level is transmitted once, without a model change.
    expect(sent.filter(frame => frame.type === "chat.set")).toEqual([
      { type: "chat.set", sessionId: "chat-1", requestId: expect.any(String), thinkingLevel: chosen },
    ]);
  });

  it.each(["confirm", "reject"])("restores the confirmed baseline when a follow-up to %s is rejected without a catalog", outcome => {
    // Given confirmed high.
    const { deliver, sent } = renderChatPane(root, chatSession);
    act(() => deliver({ type: "state", sessionId: "chat-1", isStreaming: false,
      isCompacting: false, thinkingLevel: "high" }));
    // When max is explicitly requested and its authoritative result arrives.
    act(() => choose("max"));
    const request = sent.find(frame => frame.type === "chat.set");
    if (request?.type !== "chat.set" || !request.requestId) throw new Error("missing thinking request");
    const requestId = request.requestId;
    expect(sent.filter(frame => frame.type === "chat.set")).toEqual([
      { type: "chat.set", sessionId: "chat-1", requestId, thinkingLevel: "max" },
    ]);
    act(() => {
      deliver({ type: "ack", sessionId: "chat-1", requestId, command: "set_thinking" });
      if (outcome === "confirm") deliver({ type: "control.result", sessionId: "chat-1",
        requestId, command: "set_thinking_level", success: true });
      else deliver({ type: "error", sessionId: "chat-1", requestId,
        command: "set_thinking_level", code: "provider_error", message: "thinking rejected" });
    });
    // Then the control reflects confirmation or rollback.
    const expected = outcome === "confirm" ? "max" : "high";
    expect(thinking().value).toBe(expected);

    // When a subsequent explicit change is accepted and then rejected.
    act(() => choose("low"));
    const requests = sent.filter(frame => frame.type === "chat.set");
    expect(requests).toHaveLength(2);
    const followup = requests[1];
    if (followup?.type !== "chat.set" || !followup.requestId) throw new Error("missing follow-up request");
    const followupId = followup.requestId;
    expect(followup).toEqual({ type: "chat.set", sessionId: "chat-1",
      requestId: expect.any(String), thinkingLevel: "low" });
    expect(followupId).not.toBe(requestId);
    act(() => {
      deliver({ type: "ack", sessionId: "chat-1",
        requestId: followupId, command: "set_thinking" });
      deliver({ type: "control.result", sessionId: "chat-1",
        requestId: followupId, command: "set_thinking_level",
        success: false, message: "follow-up rejected" });
    });

    // Then rollback uses the prior confirmed value, not initial high or optimistic low.
    expect(thinking().value).toBe(expected);
  });

  it("offers only the levels the selected model supports and follows a model change", () => {
    // Given two reasoning models with different supported levels, sorted as the server sends them.
    const { deliver, sent } = renderChatPane(root, chatSession);
    act(() => {
      deliver({ type: "models", sessionId: "chat-1", models: [
        { provider: "provider-a", modelId: "model-a", name: "Model A", reasoning: true, thinkingLevels: ["high", "low", "medium"] },
        { provider: "provider-b", modelId: "model-b", name: "Model B", reasoning: true, thinkingLevels: ["max", "minimal", "turbo"] },
      ] });
      deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
        model: { provider: "provider-a", modelId: "model-a" }, thinkingLevel: "high" });
    });
    // Then the thinking control lists model A's levels in canonical order, with off first.
    expect(offered()).toEqual(["off", "low", "medium", "high"]);
    expect(thinking().value).toBe("high");
    // When the confirmed model becomes model B.
    act(() => deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
      model: { provider: "provider-b", modelId: "model-b" }, thinkingLevel: "minimal" }));
    // Then the options follow model B, keeping its unknown level last.
    expect(offered()).toEqual(["off", "minimal", "max", "turbo"]);
    expect(thinking().value).toBe("minimal");
    expect(sent.filter(frame => frame.type === "chat.set")).toEqual([]);
  });

  it("keeps a reported level the selected model does not list", () => {
    // Given a model without xhigh while the engine reports xhigh.
    const { deliver } = renderChatPane(root, chatSession);
    act(() => {
      deliver({ type: "models", sessionId: "chat-1", models: [
        { provider: "openai", modelId: "gpt-5", name: "GPT-5", reasoning: true, thinkingLevels: ["low", "high"] },
      ] });
      deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
        model: { provider: "openai", modelId: "gpt-5" }, thinkingLevel: "xhigh" });
    });
    // Then the authoritative level stays visible and selected.
    expect(offered()).toEqual(["off", "low", "high", "xhigh"]);
    expect(thinking().value).toBe("xhigh");
  });

  it("removes the thinking control for a model without reasoning", () => {
    // Given a reasoning model and a non-reasoning model.
    const { deliver } = renderChatPane(root, chatSession);
    act(() => {
      deliver({ type: "models", sessionId: "chat-1", models: [
        { provider: "provider-a", modelId: "model-a", name: "Model A", reasoning: true, thinkingLevels: ["low", "high"] },
        { provider: "provider-b", modelId: "model-b", name: "Model B", reasoning: false },
      ] });
      deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
        model: { provider: "provider-a", modelId: "model-a" } });
    });
    expect(thinking()).not.toBeNull();
    // When the confirmed model has no reasoning.
    act(() => deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
      model: { provider: "provider-b", modelId: "model-b" } }));
    // Then only the model control remains.
    expect(container.querySelector(".th-thinking-picker-select")).toBeNull();
    expect(trigger().textContent).toContain("Model B");
  });

  it("changes model and thinking independently of each other", () => {
    // Given a catalog with two models and reported high state.
    const { deliver, sent } = renderChatPane(root, chatSession);
    act(() => {
      deliver({ type: "models", sessionId: "chat-1", models: [
        { provider: "provider-a", modelId: "model-a", name: "Model A" },
        { provider: "provider-b", modelId: "model-b", name: "Model B" },
      ] });
      deliver({ type: "state", sessionId: "chat-1", isStreaming: false, isCompacting: false,
        model: { provider: "provider-a", modelId: "model-a" }, thinkingLevel: "high" });
    });
    // When the model alone changes.
    act(() => trigger().click());
    const option = requireElement(Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'))
      .find(item => item.textContent?.includes("Model B")), "model B option");
    act(() => option.click());
    // Then thinking keeps its level and the request carries no level.
    const modelRequests = sent.filter(frame => frame.type === "chat.set");
    expect(modelRequests).toHaveLength(1);
    expect(modelRequests[0]).not.toHaveProperty("thinkingLevel");
    expect(thinking().value).toBe("high");
    expect(document.activeElement).toBe(trigger());
    // When thinking alone changes.
    const modelLabel = trigger().getAttribute("aria-label");
    act(() => choose("max"));
    // Then the model control is untouched and the request carries only the level.
    expect(sent.filter(frame => frame.type === "chat.set").at(-1)).toEqual(
      { type: "chat.set", sessionId: "chat-1", requestId: expect.any(String), thinkingLevel: "max" });
    expect(trigger().getAttribute("aria-label")).toBe(modelLabel);
    expect(container.querySelector(".th-model-picker-popover")).toBeNull();
  });
});

describe("ChatPane thinking disclosure", () => {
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

  function liveThinking(): HTMLElement {
    const record = container.querySelector<HTMLElement>(
      ".th-chat-live .th-chat-thinking",
    );
    if (!record) throw new Error("live thinking disclosure missing");
    return record;
  }

  function liveThinkingHead(record: HTMLElement): HTMLButtonElement {
    const head = record.querySelector<HTMLButtonElement>(".th-chat-thinking-head");
    if (!head) throw new Error("live thinking disclosure head missing");
    return head;
  }

  function liveThinkingBody(record: HTMLElement): HTMLElement {
    const body = record.querySelector<HTMLElement>(".th-chat-thinking-body");
    if (!body) throw new Error("live thinking disclosure body missing");
    return body;
  }

  function liveThinkingChevron(record: HTMLElement): HTMLElement {
    const chevron = record.querySelector<HTMLElement>(".th-chat-thinking-chevron");
    if (!chevron) throw new Error("live thinking disclosure chevron missing");
    return chevron;
  }

  // jsdom applies no external stylesheet, so the body's visible-height
  // contract is read from the stylesheet itself (same node:fs convention as
  // styles/styleContracts.test.ts, which assumes the frontend cwd): the open
  // class is the only selector lifting the track from 0fr to 1fr, so this
  // fails the moment the open-state connection is removed.
  function expectBodyRowsContract(): void {
    const css = readFileSync("src/styles/chat-transcript.css", "utf8");
    expect(css).toMatch(/\.th-chat-thinking--open\s+\.th-chat-thinking-body\s*\{[^}]*grid-template-rows:\s*1fr/);
    expect(css).toMatch(/\n\.th-chat-thinking-body\s*\{[^}]*grid-template-rows:\s*0fr/);
  }

  it("keeps the live thinking disclosure collapsed and out of the accessibility tree while reasoning streams", () => {
    const { deliver } = renderChatPane(root, chatSession);
    act(() => {
      deliver({
        type: "messageDelta",
        sessionId: "chat-1",
        delta: { kind: "thinking_delta", delta: "Deep thought in progress" },
      });
    });

    const record = liveThinking();
    const head = liveThinkingHead(record);
    const body = liveThinkingBody(record);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(record.classList.contains("th-chat-thinking--open")).toBe(false);
    expect(body.hasAttribute("inert")).toBe(true);
    expect(body.getAttribute("aria-hidden")).toBe("true");
    expect(liveThinkingChevron(record).classList.contains("th-chat-thinking-chevron--open")).toBe(false);
    expect(record.querySelector(".th-chat-thinking-label")?.textContent).toBe("chat.thinking");
    expect(record.querySelector("pre")?.textContent).toBe("Deep thought in progress");
  });

  it("reveals the streamed reasoning from the collapsed disclosure", () => {
    const { deliver } = renderChatPane(root, chatSession);
    act(() => {
      deliver({
        type: "messageDelta",
        sessionId: "chat-1",
        delta: { kind: "thinking_delta", delta: "Deep thought in progress" },
      });
    });

    const record = liveThinking();
    const head = liveThinkingHead(record);
    act(() => {
      head.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(record.classList.contains("th-chat-thinking--open")).toBe(true);
    const body = liveThinkingBody(record);
    expect(body.hasAttribute("inert")).toBe(false);
    expect(body.getAttribute("aria-hidden")).toBeNull();
    expect(liveThinkingChevron(record).classList.contains("th-chat-thinking-chevron--open")).toBe(true);
    expect(record.querySelector("pre")?.textContent).toBe("Deep thought in progress");
  });

  it("keeps the expanded attribute, body visibility, and chevron in agreement across pointer, Enter, and Space", () => {
    const { deliver } = renderChatPane(root, chatSession);
    act(() => {
      deliver({
        type: "messageDelta",
        sessionId: "chat-1",
        delta: { kind: "thinking_delta", delta: "Deep thought in progress" },
      });
    });

    const record = liveThinking();
    const head = liveThinkingHead(record);
    const body = liveThinkingBody(record);
    const chevron = liveThinkingChevron(record);
    const expectAgreement = (open: boolean): void => {
      expect(head.getAttribute("aria-expanded")).toBe(String(open));
      expect(head.getAttribute("aria-controls")).toBe(body.id);
      expect(record.classList.contains("th-chat-thinking--open")).toBe(open);
      expect(chevron.classList.contains("th-chat-thinking-chevron--open")).toBe(open);
      expect(body.hasAttribute("inert")).toBe(!open);
      expect(body.getAttribute("aria-hidden")).toBe(open ? null : "true");
      expect(body.querySelector("pre")?.textContent).toBe("Deep thought in progress");
    };

    // Pointer opens.
    act(() => {
      head.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expectAgreement(true);

    // Enter closes. jsdom does not synthesize native key activation, so the
    // press is followed by the click a browser would dispatch.
    act(() => {
      pressKey(head, "Enter");
      head.click();
    });
    expectAgreement(false);

    // Space reopens.
    act(() => {
      pressKey(head, " ");
      head.click();
    });
    expectAgreement(true);
  });

  it("keeps state coherent through rapid open-close reversal", () => {
    const { deliver } = renderChatPane(root, chatSession);
    act(() => {
      deliver({
        type: "messageDelta",
        sessionId: "chat-1",
        delta: { kind: "thinking_delta", delta: "Deep thought in progress" },
      });
    });

    const record = liveThinking();
    const head = liveThinkingHead(record);
    const body = liveThinkingBody(record);
    const chevron = liveThinkingChevron(record);
    // Reduced motion only collapses the transition duration (global.css);
    // the state encoding below is media-independent, so these agreement
    // assertions are the reduced-motion behavior as well.
    for (const expected of [true, false, true, false]) {
      act(() => {
        head.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(head.getAttribute("aria-expanded")).toBe(String(expected));
      expect(record.classList.contains("th-chat-thinking--open")).toBe(expected);
      expect(chevron.classList.contains("th-chat-thinking-chevron--open")).toBe(expected);
      expect(body.hasAttribute("inert")).toBe(!expected);
      expect(body.getAttribute("aria-hidden")).toBe(expected ? null : "true");
    }
  });

  it("keeps the open state as the only selector lifting the body track to 1fr", () => {
    expectBodyRowsContract();
  });
});

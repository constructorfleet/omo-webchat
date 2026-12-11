import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserAvatar } from "./UserAvatar";

describe("UserAvatar", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("shows the supplied image and falls back to initials when it fails", () => {
    act(() => root.render(<UserAvatar displayName="Ada Lovelace" avatarUrl="https://avatars.example/ada.png" />));
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://avatars.example/ada.png");

    act(() => image?.dispatchEvent(new Event("error")));

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".th-user-menu-avatar")?.textContent).toBe("AL");
  });

  it("shows initials when no image URL is available", () => {
    act(() => root.render(<UserAvatar displayName="Ada Lovelace" />));
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".th-user-menu-avatar")?.textContent).toBe("AL");
  });
});

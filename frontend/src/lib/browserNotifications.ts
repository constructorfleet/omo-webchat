import { useEffect, useState } from "react";

/** All direct Notification API access lives here so feature code can stay
 * feature-detected and testable. */
export type BrowserNotificationPermission = NotificationPermission | "unsupported";

export interface BrowserNotificationInput {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly onClick: () => void;
}

export function browserNotificationPermission(): BrowserNotificationPermission {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.requestPermission();
}

export function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(pageHidden);
  useEffect(() => {
    const onChange = (): void => setHidden(pageHidden());
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return hidden;
}

/** Raises one browser notification when the permission and page state allow
 * it; returns false when the browser cannot show it. */
export function showBrowserNotification(input: BrowserNotificationInput): boolean {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  try {
    const notification = new Notification(input.title, { body: input.body, tag: input.tag });
    notification.onclick = (): void => {
      if (typeof window.focus === "function") window.focus();
      try {
        input.onClick();
      } finally {
        notification.close();
      }
    };
    return true;
  } catch {
    return false;
  }
}

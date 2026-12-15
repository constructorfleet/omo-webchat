import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { assertNever } from "../../lib/assertNever";
import { apiErrorCode } from "../../lib/api";
import { connectChat } from "../../lib/chatWs";
import type { ChatClient, ProviderServerFrame } from "../../lib/chatWs";
import type { ProviderPromptFrame } from "../../lib/contract/types_gen";
import {
  cancelUserProviderLogin,
  startUserProviderLogin,
} from "./providers";
import type { UserProvider } from "./providers";
import { providerErrorMessage, providerLoginURL } from "./providerErrors";
import type { ProviderMessage } from "./useProviderCatalog";

export interface ProviderLoginResult {
  readonly provider: string;
  readonly state: "success" | "failed" | "cancelled";
}

export interface ProviderLoginState {
  readonly socketReady: boolean;
  readonly startingProvider: string | null;
  readonly activeProvider: string | null;
  readonly loginBusy: boolean;
  readonly error: ProviderMessage | null;
  readonly result: ProviderLoginResult | null;
  readonly localCallback: boolean;
  readonly loginURL: string | null;
  readonly prompt: ProviderPromptFrame | null;
  readonly promptValue: string;
  readonly promptBusy: boolean;
  readonly start: (provider: UserProvider) => Promise<void>;
  readonly openLogin: () => void;
  readonly cancel: () => Promise<boolean>;
  readonly close: () => Promise<boolean>;
  readonly setPromptValue: (value: string) => void;
  readonly submitPrompt: () => void;
}

export function useProviderLogin(
  open: boolean,
  onLoginComplete: () => Promise<void>,
): ProviderLoginState {
  const { t } = useT();
  const [socketReady, setSocketReady] = useState(false);
  const [startingProvider, setStartingProvider] = useState<string | null>(null);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [error, setError] = useState<ProviderMessage | null>(null);
  const [result, setResult] = useState<ProviderLoginResult | null>(null);
  const [localCallback, setLocalCallback] = useState(false);
  const [loginURL, setLoginURL] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<ProviderPromptFrame | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [promptBusy, setPromptBusy] = useState(false);
  const socketRef = useRef<ChatClient | null>(null);
  const popupRef = useRef<Window | null>(null);
  const activeProviderRef = useRef<string | null>(null);
  const loginFlowStartedRef = useRef(false);
  const startRequestRef = useRef<Promise<unknown> | null>(null);
  const closeRequestedRef = useRef(false);

  const closePopup = useCallback((): void => {
    const popup = popupRef.current;
    popupRef.current = null;
    popup?.close();
  }, []);

  // Opens about:blank first: a cross-origin window rejects the opener write.
  const openPopup = useCallback((url: string): boolean => {
    const popup = window.open("about:blank", "_blank");
    if (popup === null) return false;
    popup.opener = null;
    popup.location.assign(url);
    popupRef.current = popup;
    return true;
  }, []);

  const clearActiveLogin = useCallback((): void => {
    loginFlowStartedRef.current = false;
    activeProviderRef.current = null;
    setActiveProvider(null);
    setLocalCallback(false);
    setLoginURL(null);
    setPrompt(null);
    setPromptValue("");
  }, []);

  const cancel = useCallback(async (): Promise<boolean> => {
    const provider = activeProviderRef.current;
    if (!loginFlowStartedRef.current || provider === null) return true;
    setError(null);
    try {
      await cancelUserProviderLogin();
      clearActiveLogin();
      setResult({ provider, state: "cancelled" });
      closePopup();
      return true;
    } catch (error) {
      if (error instanceof Error) {
        setError({ provider, text: t("providers.error.cancel") });
        return false;
      }
      throw error;
    }
  }, [clearActiveLogin, closePopup, t]);

  const handleProviderFrame = useCallback((frame: ProviderServerFrame): void => {
    switch (frame.type) {
      case "provider.login":
        if (activeProviderRef.current !== frame.provider) return;
        clearActiveLogin();
        setResult({
          provider: frame.provider,
          state: frame.success ? "success" : "failed",
        });
        closePopup();
        void onLoginComplete();
        return;
      case "provider.prompt":
        if (activeProviderRef.current !== frame.provider) return;
        setPrompt(frame);
        setPromptValue(frame.options?.[0] ?? "");
        setError(null);
        return;
      default:
        return assertNever(frame);
    }
  }, [clearActiveLogin, closePopup, onLoginComplete]);

  useEffect(() => {
    if (!open) {
      setSocketReady(false);
      return;
    }
    const client = connectChat({
      onAttempt: () => setSocketReady(false),
      onHello: () => setSocketReady(true),
      onClose: () => setSocketReady(false),
      onFrame: () => undefined,
      onProviderFrame: handleProviderFrame,
    });
    socketRef.current = client;
    return () => {
      socketRef.current = null;
      client.close();
      popupRef.current?.close();
      popupRef.current = null;
    };
  }, [handleProviderFrame, open]);

  const start = useCallback(async (provider: UserProvider): Promise<void> => {
    if (!socketReady || startingProvider !== null || activeProviderRef.current !== null) return;
    setError(null);
    setResult(null);
    setStartingProvider(provider.id);
    // The login is live from the request on: a provider can ask for an account name or login
    // method before it has a sign-in URL, and the start request only returns with that URL.
    activeProviderRef.current = provider.id;
    loginFlowStartedRef.current = true;
    setActiveProvider(provider.id);
    const request = startUserProviderLogin(provider.id);
    startRequestRef.current = request;
    try {
      const response = await request;
      if (activeProviderRef.current !== provider.id) {
        // Cancelled before the server registered the flow: that cancel found nothing to stop.
        closePopup();
        void cancelUserProviderLogin().catch((error: unknown) => {
          if (!(error instanceof Error)) throw error;
          setError({ provider: provider.id, text: t("providers.error.cancel") });
        });
        return;
      }
      setLocalCallback(response.localCallback);
      const url = providerLoginURL(response.url);
      if (url === null) {
        setError({ provider: provider.id, text: t("providers.error.generic") });
        await cancel();
        return;
      }
      if (closeRequestedRef.current) return;
      setLoginURL(url);
      // No tab opens before the URL: providers may prompt first, here.
      // A browser that blocks this late open leaves the open-sign-in button.
      openPopup(url);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      closePopup();
      // A cancel or the login's own result frame already settled this login.
      if (activeProviderRef.current !== provider.id) {
        if (apiErrorCode(error) === "provider_callback_busy") {
          setError({ provider: provider.id, text: providerErrorMessage(error, t) });
        }
        return;
      }
      clearActiveLogin();
      if (!closeRequestedRef.current) {
        setError({ provider: provider.id, text: providerErrorMessage(error, t) });
      }
    } finally {
      if (startRequestRef.current === request) startRequestRef.current = null;
      setStartingProvider(null);
    }
  }, [cancel, clearActiveLogin, closePopup, openPopup, socketReady, startingProvider, t]);

  const openLogin = useCallback((): void => {
    const provider = activeProviderRef.current;
    if (loginURL === null || provider === null) return;
    closePopup();
    setError(openPopup(loginURL) ? null : { provider, text: t("providers.popupBlocked") });
  }, [closePopup, loginURL, openPopup, t]);

  const close = useCallback(async (): Promise<boolean> => {
    if (closeRequestedRef.current) return false;
    closeRequestedRef.current = true;
    // Cancel before waiting: a start request stays pending while the provider waits on a prompt answer.
    if (!(await cancel())) {
      closeRequestedRef.current = false;
      return false;
    }
    const pendingStart = startRequestRef.current;
    if (pendingStart !== null) {
      try {
        await pendingStart;
      } catch (error) {
        if (!(error instanceof Error)) throw error;
      }
    }
    closePopup();
    closeRequestedRef.current = false;
    return true;
  }, [cancel, closePopup]);

  const submitPrompt = useCallback((): void => {
    const currentPrompt = prompt;
    const client = socketRef.current;
    if (currentPrompt === null || client === null || !socketReady || promptBusy) return;
    setPromptBusy(true);
    setError(null);
    const sent = client.send({
      type: "provider.answer",
      requestId: currentPrompt.requestId,
      value: promptValue,
    });
    if (sent) {
      setPrompt(null);
      setPromptValue("");
    } else {
      setError({ provider: currentPrompt.provider, text: t("providers.error.generic") });
    }
    setPromptBusy(false);
  }, [prompt, promptBusy, promptValue, socketReady, t]);

  return {
    socketReady,
    startingProvider,
    activeProvider,
    loginBusy: startingProvider !== null || activeProvider !== null,
    error,
    result,
    localCallback,
    loginURL,
    prompt,
    promptValue,
    promptBusy,
    start,
    openLogin,
    cancel,
    close,
    setPromptValue,
    submitPrompt,
  };
}

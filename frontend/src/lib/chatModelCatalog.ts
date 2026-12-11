import { useSyncExternalStore } from "react";
import type { ModelInfo } from "./contract/types_gen";

const listeners = new Set<() => void>();
const catalogs = new Map<string, readonly ModelInfo[]>();
let snapshot: readonly ModelInfo[] = [];

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): readonly ModelInfo[] {
  return snapshot;
}

function publish(): void {
  const unique = new Map<string, ModelInfo>();
  for (const models of catalogs.values()) {
    for (const model of models) unique.set(`${model.provider}/${model.modelId}`, model);
  }
  snapshot = [...unique.values()];
  for (const listener of listeners) listener();
}

export function publishChatModelCatalog(sessionId: string, models: readonly ModelInfo[]): void {
  catalogs.set(sessionId, models);
  publish();
}

export function removeChatModelCatalog(sessionId: string): void {
  if (!catalogs.delete(sessionId)) return;
  publish();
}

export function useAvailableModelCatalog(): readonly ModelInfo[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

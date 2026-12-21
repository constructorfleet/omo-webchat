export type HookType =
  | "Observer"
  | "Guard"
  | "Transformer"
  | "Enricher"
  | "Validator"
  | "Interceptor"
  | "Orchestrator"
  | "Finalizer";

export interface HookSetting {
  readonly id: string;
  readonly enabled: boolean;
  readonly event: "SessionStart" | "SubagentStart" | "SubagentStop" | "SessionEnd" | "SessionDelete";
  readonly type: HookType;
}

export interface HookBundle {
  readonly id: string;
  readonly hookIds: readonly string[];
}

export interface ProjectHookCatalog {
  readonly hooks: readonly HookSetting[];
  readonly bundles: readonly HookBundle[];
  readonly nativeConfigPath: string;
  readonly rulesPath: string;
}

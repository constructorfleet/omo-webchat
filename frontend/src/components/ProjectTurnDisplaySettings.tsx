import { TurnDisplaySettingsEditor } from "../features/turnDisplay/TurnDisplaySettingsEditor";
import { useTurnDisplaySettings } from "../features/turnDisplay/useTurnDisplaySettings";

export interface ProjectTurnDisplaySettingsProps {
  readonly workspaceId: string;
}

export function ProjectTurnDisplaySettings({ workspaceId }: ProjectTurnDisplaySettingsProps) {
  const state = useTurnDisplaySettings({ kind: "project", wsId: workspaceId });
  return <TurnDisplaySettingsEditor scope={{ kind: "project", wsId: workspaceId }} state={state} />;
}
